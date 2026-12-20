import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { importLocalSensor, localSensorHistory, parseSensorImport } from "./import.js";
const batch = {
  sourceId: "test-sensor",
  label: "Patio",
  placement: "outdoor",
  readings: [{ observedAt: "2024-07-05T14:25:00Z", temperatureC: 0, humidityPct: 43 }],
};
describe("local sensor import", () => {
  it("preserves observed time, zero measurements and placement", () => {
    expect(parseSensorImport(batch)).toMatchObject({
      id: batch.sourceId,
      placement: "outdoor",
      readings: [{ observedAt: "2024-07-05T14:25:00.000Z", values: { temperatureC: 0, humidityPct: 43 } }],
    });
  });
  it("rejects invented dates, unknown units, script fields and duplicate times", () => {
    expect(() => parseSensorImport({ ...batch, url: "http://localhost" })).toThrow("Unknown");
    expect(() => parseSensorImport({ ...batch, readings: [{ observedAt: "2024-02-30T12:00:00Z", temperatureC: 3 }] })).toThrow("valid UTC");
    expect(() => parseSensorImport({ ...batch, readings: [...batch.readings, ...batch.readings] })).toThrow("one reading");
    expect(() => parseSensorImport({ ...batch, readings: [{ ...batch.readings[0], humidityPct: 102 }] })).toThrow("range");
  });
});
const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("sensor imports persist in PostgreSQL", () => {
  it("deduplicates exact retries and rolls back changed history", async () => {
    const db = new Database(url ?? "");
    const input = { ...batch, sourceId: "test-" + randomUUID() };
    try {
      expect(await importLocalSensor(db, input)).toMatchObject({ inserted: 1, duplicates: 0 });
      expect(await importLocalSensor(db, input)).toMatchObject({ inserted: 0, duplicates: 1 });
      const bad = {
        ...input,
        readings: [
          { ...input.readings[0], observedAt: "2024-07-05T14:22:00Z" },
          { ...input.readings[0], temperatureC: 3 },
        ],
      };
      await expect(importLocalSensor(db, bad)).rejects.toThrow("already stored");
      expect(await localSensorHistory(db, input.sourceId)).toMatchObject([{ temperatureC: 0, humidityPct: 43 }]);
    } finally {
      await db.close();
    }
  });
});
