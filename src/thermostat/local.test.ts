import { describe, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import { listThermostats, readThermostat, saveThermostat, testThermostat, thermostatHistory } from "./local.js";

const metadata = { brand: "daikin", model: "oneplus", api_ver: 1, firmware: "2.1.0" };
const sample = { spaceTemp: 20.5, spaceHum: 0, state: 3, tempUnits: 0 };
const target = { ip: "192.168.87.20", label: "Thermostat fixture" };
describe("Daikin read-only local connector", () => {
  it("uses the two fixed read endpoints, keeps Celsius and preserves zero humidity", async () => {
    const mock = vi.fn().mockResolvedValueOnce(metadata).mockResolvedValueOnce(sample);
    await expect(testThermostat(target, mock)).resolves.toMatchObject({
      brand: "daikin",
      reading: { temperatureC: 20.5, humidityPct: 0, state: "heating" },
    });
    expect(mock.mock.calls).toEqual([
      [{ ...target, port: 8081 }, "/"],
      [{ ...target, port: 8081 }, "/query/info"],
    ]);
  });
  it("rejects non-private addresses, unknown protocols, arbitrary ports and unsupported fixtures", async () => {
    const mock = vi.fn().mockResolvedValue({ api_ver: 2 });
    for (const ip of [
      "127.0.0.1",
      "169.254.169.254",
      "192.168.01.2",
      "172.32.0.1",
      "example.org",
      "http://192.168.1.1",
      "::1",
      "[::ffff:c0a8:1]",
    ]) {
      await expect(testThermostat({ ip }, mock)).rejects.toThrow();
    }
    await expect(testThermostat({ ...target, port: 443 }, mock)).rejects.toThrow("port");
    expect(mock).not.toHaveBeenCalled();
    await expect(testThermostat(target, mock)).rejects.toThrow("supported");
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("leaves unrecognized state and missing humidity unknown", async () => {
    const mock = vi.fn().mockResolvedValueOnce(metadata).mockResolvedValueOnce({ spaceTemp: 21, state: 55 });
    await expect(testThermostat(target, mock)).resolves.toMatchObject({ reading: { humidityPct: null, state: "unknown" } });
  });
});

const database = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!database)("Daikin PostgreSQL recording", () => {
  it("saves and records readings without exposing private addresses", async () => {
    const db = new Database(database ?? "");
    const mock = vi
      .fn()
      .mockResolvedValueOnce(metadata)
      .mockResolvedValueOnce(sample)
      .mockResolvedValueOnce(metadata)
      .mockResolvedValueOnce({ ...sample, spaceTemp: 21.2 });
    try {
      const saved = await saveThermostat(db, target, mock);
      expect(saved).not.toHaveProperty("ip");
      expect((await listThermostats(db)).find((r) => r.id === saved.id)).not.toHaveProperty("ip");
      const later = await readThermostat(db, saved.id, mock);
      expect(later.reading.temperatureC).toBe(21.2);
      const history = await thermostatHistory(db, saved.id);
      expect(history.map((r) => r.temperatureC)).toEqual([21.2, 20.5]);
    } finally {
      await db.close();
    }
  });
});
