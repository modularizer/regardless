import http from "node:http";
import { describe, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import {
  fetchHomeAssistantState,
  homeAssistantHistory,
  listHomeAssistant,
  parseHomeAssistantConfig,
  readHomeAssistant,
  readHomeAssistantState,
  saveHomeAssistant,
  testHomeAssistant,
} from "./local.js";

const fixture = {
  entity_id: "sensor.temperature",
  state: "0",
  attributes: { friendly_name: "Porch", unit_of_measurement: "°C", device_class: "temperature" },
  last_changed: "2025-11-05T00:00:00Z",
  last_reported: "2025-11-05T01:21:00.123456+00:00",
};
const config = { ip: "192.168.44.55", entityId: "sensor.temperature" };
describe("Home Assistant read-only connector", () => {
  it("validates the exact private literal destination and single numeric sensor entity", () => {
    expect(parseHomeAssistantConfig(config)).toEqual({ ...config, protocol: "http", port: 8123 });
    for (const ip of ["127.0.0.1", "169.254.169.254", "1.1.1.1", "192.168.0.10.example.com", "http://192.168.1.1", "::1", "192.168.01.1"]) {
      expect(() => parseHomeAssistantConfig({ ...config, ip })).toThrow();
    }
    for (const entityId of ["light.on", "sensor.%2f", "sensor.test/api", "sensor.a?b", "sensor.two;toggle"])
      expect(() => parseHomeAssistantConfig({ ...config, entityId })).toThrow();
    expect(() => parseHomeAssistantConfig({ ...config, token: "not allowed" })).toThrow("Unknown");
  });
  it("retains zero, source time, recording time and units, never reading unavailable or wrong entity", () => {
    expect(readHomeAssistantState(fixture, config.entityId, new Date("2025-11-05T03:00:00Z"))).toEqual({
      label: "Porch",
      reading: {
        value: 0,
        unit: "°C",
        deviceClass: "temperature",
        observedAt: "2025-11-05T01:21:00.123Z",
        recordedAt: "2025-11-05T03:00:00.000Z",
      },
    });
    expect(() => readHomeAssistantState({ ...fixture, state: "unavailable" }, config.entityId)).toThrow("numeric");
    expect(() => readHomeAssistantState(fixture, "sensor.different")).toThrow("different");
    expect(() => readHomeAssistantState({ ...fixture, last_reported: "invalid", last_changed: null }, config.entityId)).toThrow(
      "report time",
    );
  });
  it("makes one GET with scoped credentials, rejects a redirect, bounds response size", async () => {
    const requests: Array<{ method: string | undefined; url: string | undefined; auth: string | undefined }> = [];
    let mode: "valid" | "redirect" | "large" = "valid";
    const server = http.createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, auth: req.headers.authorization });
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/api/services/thermostat/set" }).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (mode === "large") {
        res.write(" ".repeat(65000));
        res.end(" ".repeat(1000));
      } else res.end(JSON.stringify(fixture));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Missing fixture port");
      // Only fixtures redirect socket placement, verifying constructor arguments first.
      const request = (options: http.RequestOptions, callback: (res: http.IncomingMessage) => void) => {
        expect(options.hostname).toBe(config.ip);
        return http.request({ ...options, hostname: "127.0.0.1", port: addr.port }, callback);
      };
      const requester = { http: request, https: vi.fn() };
      const run = () => fetchHomeAssistantState(parseHomeAssistantConfig(config), "fixture-token", requester);
      expect(await run()).toEqual(fixture);
      mode = "redirect";
      await expect(run()).rejects.toThrow("redirected");
      mode = "large";
      await expect(run()).rejects.toThrow("size limit");
      expect(requests).toEqual(
        Array.from({ length: 3 }, () => ({ method: "GET", url: "/api/states/sensor.temperature", auth: "Bearer fixture-token" })),
      );
      expect(requester.https).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
  it("never sends the token to a different IP, port, or protocol", async () => {
    vi.stubEnv("REGARDLESS_HA_TOKEN", "fixture-token");
    vi.stubEnv("REGARDLESS_HA_ORIGIN", "http://192.168.44.55:8123");
    const load = vi.fn().mockResolvedValue(fixture);
    try {
      for (const changed of [{ ip: "192.168.44.56" }, { port: 8124 }, { protocol: "https" }]) {
        await expect(testHomeAssistant({ ...config, ...changed }, load)).rejects.toMatchObject({ status: 403 });
      }
      expect(load).not.toHaveBeenCalled();
      expect((await testHomeAssistant(config, load)).reading.value).toBe(0);
      expect(load.mock.calls[0]?.[1]).toBe("fixture-token");
      vi.stubEnv("REGARDLESS_HA_ORIGIN", "http://192.168.44.55:8123/unexpected");
      await expect(testHomeAssistant(config, load)).rejects.toMatchObject({ status: 503 });
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("fails before any network activity if the server token is not configured", async () => {
    vi.stubEnv("REGARDLESS_HA_ORIGIN", "http://192.168.44.55:8123");
    vi.stubEnv("REGARDLESS_HA_TOKEN", "");
    const load = vi.fn();
    try {
      await expect(testHomeAssistant(config, load)).rejects.toMatchObject({ status: 503 });
      expect(load).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("Home Assistant PostgreSQL", () => {
  it("stores samples and outbox facts, deduplicates readback, never exposes or persists credentials", async () => {
    vi.stubEnv("REGARDLESS_HA_ORIGIN", "http://192.168.44.55:8123");
    vi.stubEnv("REGARDLESS_HA_TOKEN", "temporary-fixture-token");
    const db = new Database(connection ?? "");
    const input = { ...config, entityId: "sensor.temperature_" + Math.random().toString(36).slice(2), label: "Side porch" };
    const mock = vi.fn().mockResolvedValue({ ...fixture, entity_id: input.entityId });
    try {
      const saved = await saveHomeAssistant(db, input, mock);
      expect(saved).toMatchObject({ entityId: input.entityId, label: "Side porch", reading: { value: 0, unit: "°C" } });
      expect(mock.mock.calls[0]?.[1]).toBe("temporary-fixture-token");
      expect(await readHomeAssistant(db, saved.id, mock)).toEqual(saved);
      mock.mockResolvedValue({ ...fixture, entity_id: input.entityId, state: "1.5" });
      expect((await readHomeAssistant(db, saved.id, mock)).reading.value).toBe(1.5);
      expect((await homeAssistantHistory(db, saved.id)).readings.map((row) => row.value)).toEqual([1.5, 0]);
      expect((await listHomeAssistant(db)).find((row) => row.id === saved.id)).toMatchObject({ reading: { value: 1.5 } });
      expect(JSON.stringify(await listHomeAssistant(db))).not.toContain(config.ip);
      const events = await db.pool.query(
        "SELECT payload FROM domain_events WHERE event_type='homeAssistant.sampleRecorded' AND payload->>'sourceId'=$1",
        [saved.id],
      );
      expect(events.rows).toHaveLength(2);
      expect(JSON.stringify(events.rows)).not.toContain("temporary-fixture-token");
    } finally {
      await db.close();
      vi.unstubAllEnvs();
    }
  });
});
