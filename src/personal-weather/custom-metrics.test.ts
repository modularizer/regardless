import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import {
  listCustomMetrics,
  parseCustomMetricDefinition,
  parseCustomMetricReadings,
  resolveCustomMetrics,
  saveCustomMetric,
} from "./custom-metrics.js";

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

describe("custom metric inputs", () => {
  it("accepts readable custom names and optional units without reserved metric names", () => {
    expect(parseCustomMetricDefinition({ id, label: "  Atmospheric conductivity  ", unit: "  fS/m " })).toEqual({
      id,
      label: "Atmospheric conductivity",
      unit: "fS/m",
      description: "",
    });
    expect(parseCustomMetricDefinition({ id, label: "Bear visits" }).unit).toBe("");
    expect(() => parseCustomMetricDefinition({ id, label: " \t" })).toThrow("metric name");
    expect(() => parseCustomMetricDefinition({ id, label: "valid", unit: "x".repeat(31) })).toThrow("unit");
    expect(() => parseCustomMetricDefinition({ id, label: "valid", description: "a\0b" })).toThrow("description");
  });
  it("keeps zero, permits negative values and normalizes reading order", () => {
    expect(parseCustomMetricReadings()).toEqual([]);
    expect(
      parseCustomMetricReadings([
        { id: other, value: -0.004 },
        { id, value: -0 },
      ]),
    ).toEqual([
      { id, value: 0 },
      { id: other, value: -0.004 },
    ]);
  });
  it("rejects duplicates, unknown fields, fake labels, nonfinite values and unbounded entries", () => {
    expect(() =>
      parseCustomMetricReadings([
        { id, value: 0 },
        { id, value: 1 },
      ]),
    ).toThrow("different");
    expect(() => parseCustomMetricReadings([{ id, value: 0, label: "Fake metric" }])).toThrow("malformed");
    expect(() => parseCustomMetricReadings([{ id, value: Infinity }])).toThrow("finite");
    expect(() => parseCustomMetricReadings([{ id, value: "1" }])).toThrow("number");
    expect(() => parseCustomMetricReadings(Array(33).fill({ id, value: 0 }))).toThrow("32");
  });
});
const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("private metric PostgreSQL catalog", () => {
  it("deduplicates retries, snapshots units, and cannot resolve another owner's definition", async () => {
    const db = new Database(url ?? "");
    const metric = { id: randomUUID(), label: "Spring conductivity " + randomUUID(), unit: "fS/m" };
    const unrelated = randomUUID();
    try {
      const [first, second] = await Promise.all([saveCustomMetric(db, metric), saveCustomMetric(db, metric)]);
      expect(first).toEqual(second);
      expect((await db.pool.query("SELECT payload FROM domain_events WHERE correlation_id=$1", [metric.id])).rows).toEqual([
        { payload: { metricId: metric.id } },
      ]);
      await expect(saveCustomMetric(db, { ...metric, id: randomUUID(), label: metric.label.toUpperCase() })).rejects.toMatchObject({
        status: 409,
      });
      await expect(saveCustomMetric(db, { ...metric, unit: "other" })).rejects.toMatchObject({ status: 409 });
      const reading = [{ id: metric.id, value: 0 }];
      expect(await db.transaction((client) => resolveCustomMetrics(client, reading))).toEqual([{ ...metric, value: 0 }]);
      await db.pool.query("INSERT INTO personal_custom_metrics(owner_id,id,label) VALUES ($1,$2,$3)", [
        "unrelated-owner",
        unrelated,
        "Private Other",
      ]);
      expect((await listCustomMetrics(db)).some((item) => item.id === unrelated)).toBe(false);
      await expect(db.transaction((client) => resolveCustomMetrics(client, [{ id: unrelated, value: 1 }]))).rejects.toMatchObject({
        status: 404,
      });
    } finally {
      await db.close();
    }
  });
});
