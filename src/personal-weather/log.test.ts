import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { saveCustomMetric } from "./custom-metrics.js";
import { Database } from "../storage/database.js";
import { parseEntry, personalWeatherDay, resolveLocalTime, savePersonalWeather } from "./log.js";

const point = { latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles" };
const valid = () => ({
  id: randomUUID(),
  kind: "observation",
  ...point,
  localTime: "2026-07-15T12:30",
  notes: "  Hail on the deck.  ",
  measurements: { temperatureC: 0, precipitationMm: 0 },
});
describe("personal weather inputs", () => {
  it("accepts reported feels-like measurements in observations and personal forecasts", () => {
    for (const kind of ["observation", "forecast"])
      expect(parseEntry({ ...valid(), kind, notes: "", measurements: { apparentTemperatureC: 0, temperatureC: 4 } }).measurements).toEqual({
        apparentTemperatureC: 0,
        temperatureC: 4,
      });
    expect(() => parseEntry({ ...valid(), measurements: { apparentTemperatureC: 101 } })).toThrow("out of range");
  });
  it("keeps zeros, notes, timestamps and half-hour offsets", () => {
    expect(parseEntry(valid())).toMatchObject({
      notes: "Hail on the deck.",
      measurements: { temperatureC: 0, precipitationMm: 0 },
      validAt: "2026-07-15T19:30:00.000Z",
    });
    expect(resolveLocalTime("2026-07-15T12:30", "Asia/Kolkata")).toBe("2026-07-15T07:00:00.000Z");
  });
  it("accepts optional hair details without treating omitted facial hair as none", () => {
    const outfit = { ...valid(), notes: "", measurements: {}, hairLength: "  Shoulder-length  " };
    expect(parseEntry(outfit)).toMatchObject({ hairLength: "Shoulder-length", facialHair: "" });
    expect(parseEntry({ ...outfit, facialHair: "None" }).facialHair).toBe("None");
    expect(() => parseEntry({ ...outfit, hairLength: "   " })).toThrow("Add");
    expect(() => parseEntry({ ...outfit, facialHair: "x".repeat(81) })).toThrow("80 characters");
    expect(() => parseEntry({ ...outfit, hairLength: 3 })).toThrow("80 characters");
    expect(() => parseEntry({ ...outfit, kind: "forecast" })).toThrow("observation");
  });
  it("keeps water measurements, zero readings and tide references distinct", () => {
    const base = { ...valid(), notes: "", measurements: {} };
    expect(
      parseEntry({ ...base, marine: { waveHeightM: 0, tideHeightM: -0.2, tideDatum: " MLLW ", shoreWind: "offshore" } }).marine,
    ).toEqual({ waveHeightM: 0, tideHeightM: -0.2, tideDatum: "MLLW", shoreWind: "offshore" });
    expect(() => parseEntry({ ...base, marine: { tideHeightM: 0 } })).toThrow("needs a reference");
    expect(() => parseEntry({ ...base, marine: { waterVisibilityM: -1 } })).toThrow("range");
    expect(parseEntry({ ...base, kind: "forecast", marine: { wavePeriodS: 9, chop: "light" } }).marine).toEqual({
      wavePeriodS: 9,
      chop: "light",
    });
    expect(parseEntry({ ...base, lakeIce: { coveragePct: 0 } }).lakeIce).toEqual({ coveragePct: 0 });
    expect(() => parseEntry({ ...base, kind: "forecast", lakeIce: { coveragePct: 0 } })).toThrow("observation");
  });
  it("rejects invalid dates and DST times without guessing", () => {
    expect(() => resolveLocalTime("2026-02-29T12:30", point.timezone)).toThrow("valid local");
    expect(() => resolveLocalTime("2026-03-08T02:30", point.timezone)).toThrow("doesn’t exist");
    expect(() => resolveLocalTime("2026-11-01T01:30", point.timezone)).toThrow("twice");
  });
  it("allows only permitted fields, notes-only or readings-only, and reserves probability for forecasts", () => {
    expect(parseEntry({ ...valid(), measurements: {} }).notes).toBeTruthy();
    expect(parseEntry({ ...valid(), notes: "" }).measurements.temperatureC).toBe(0);
    expect(() => parseEntry({ ...valid(), notes: "  ", measurements: {} })).toThrow("Add");
    expect(parseEntry({ ...valid(), notes: "", measurements: {}, layersAdded: " shell " })).toMatchObject({ layersAdded: "shell" });
    expect(() => parseEntry({ ...valid(), kind: "forecast", layersAdded: "shell" })).toThrow("observation");
    expect(() => parseEntry({ ...valid(), recordedAt: "2025-01-01" })).toThrow("Unknown");
    expect(() => parseEntry({ ...valid(), measurements: { temperatureC: "5" } })).toThrow("range");
    expect(() => parseEntry({ ...valid(), measurements: { precipitationProbabilityPct: 50 } })).toThrow("forecast");
  });
});

const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("personal weather PostgreSQL", () => {
  it("records observation and prediction separately, with time and exactly one event per entry", async () => {
    const db = new Database(connection ?? "");
    const coords = { latitude: 70.1234, longitude: -154.5678, timezone: "UTC" };
    const today = new Date(),
      observed = new Date(+today - 86_400_000).toISOString().slice(0, 16);
    const target = new Date(+today + 86_400_000).toISOString().slice(0, 16);
    const first = {
      ...valid(),
      ...coords,
      localTime: observed,
      clothing: "Jeans",
      activity: "Hiking",
      comfort: "just-right",
      layersKeptOn: "Fleece",
      layersTakenOff: "Vest",
      layersAdded: "Shell",
    };
    const second = {
      ...valid(),
      ...coords,
      id: randomUUID(),
      kind: "forecast",
      localTime: target,
      measurements: { precipitationProbabilityPct: 10 },
    };
    try {
      const [one, repeat] = await Promise.all([savePersonalWeather(db, first), savePersonalWeather(db, first)]);
      const prediction = await savePersonalWeather(db, second);
      expect(one).toEqual(repeat);
      expect(one).toMatchObject({
        clothing: "Jeans",
        activity: "Hiking",
        comfort: "just-right",
        layersKeptOn: "Fleece",
        layersTakenOff: "Vest",
        layersAdded: "Shell",
      });
      expect(one).not.toHaveProperty("hairLength");
      expect(one).not.toHaveProperty("facialHair");
      const hairOnly = {
        ...first,
        id: randomUUID(),
        notes: "",
        measurements: {},
        clothing: "",
        activity: "",
        comfort: null,
        layersKeptOn: "",
        layersTakenOff: "",
        layersAdded: "",
        hairLength: "Long",
        facialHair: "Trimmed beard",
      };
      const savedHair = await savePersonalWeather(db, hairOnly);
      expect(savedHair).toMatchObject({ hairLength: "Long", facialHair: "Trimmed beard" });
      expect(await savePersonalWeather(db, hairOnly)).toEqual(savedHair);
      await expect(savePersonalWeather(db, { ...hairOnly, facialHair: "None" })).rejects.toMatchObject({ status: 409 });
      expect((await personalWeatherDay(db, { ...coords, date: observed.slice(0, 10) })).entries).toContainEqual(savedHair);
      const metric = await saveCustomMetric(db, { id: randomUUID(), label: "Visibility at pier " + first.id.slice(0, 6), unit: "m" });
      const marineForecast = {
        ...second,
        id: randomUUID(),
        measurements: {},
        notes: "",
        marine: { wavePeriodS: 12, tideHeightM: -0.2, tideDatum: "MLLW", shoreWind: "offshore" },
        customMetrics: [{ id: metric.id, value: 0 }],
      };
      const sea = await savePersonalWeather(db, marineForecast);
      expect(sea).toMatchObject({
        kind: "forecast",
        marine: marineForecast.marine,
        customMetrics: [{ id: metric.id, value: 0, label: metric.label, unit: "m" }],
      });
      await saveCustomMetric(db, { ...metric, label: metric.label + " edited" });
      expect(await savePersonalWeather(db, marineForecast)).toEqual(sea);
      const iceEntry = {
        ...hairOnly,
        id: randomUUID(),
        hairLength: "",
        facialHair: "",
        lakeIce: {
          coveragePct: 50,
          minThicknessCm: 0,
          maxThicknessCm: 20,
          averageThicknessCm: 8,
          spots: [
            { label: "North dock", latitude: 45, longitude: -121, thicknessCm: 0 },
            { latitude: 45.1, longitude: -121, thicknessCm: 12 },
          ],
        },
      };
      const ice = await savePersonalWeather(db, iceEntry);
      expect(ice).toMatchObject({ lakeIce: iceEntry.lakeIce });
      expect(await savePersonalWeather(db, iceEntry)).toEqual(ice);
      await expect(savePersonalWeather(db, { ...iceEntry, lakeIce: { coveragePct: 70 } })).rejects.toMatchObject({ status: 409 });
      expect(one.validAt < one.recordedAt).toBe(true);
      expect(prediction.recordedAt < prediction.validAt).toBe(true);
      expect(prediction).toMatchObject({ kind: "forecast", measurements: { precipitationProbabilityPct: 10 } });
      await expect(savePersonalWeather(db, { ...first, notes: "different" })).rejects.toThrow("different report");
      await expect(savePersonalWeather(db, { ...second, id: randomUUID(), localTime: observed })).rejects.toThrow("future time");
      await expect(savePersonalWeather(db, { ...first, id: randomUUID(), localTime: target })).rejects.toThrow("future");
      expect((await personalWeatherDay(db, { ...coords, date: target.slice(0, 10) })).entries.map((x) => x.id)).toEqual(
        expect.arrayContaining([second.id, marineForecast.id]),
      );
      expect((await personalWeatherDay(db, { ...coords, latitude: 71, date: target.slice(0, 10) })).entries).toEqual([]);
      const events = await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [first.id]);
      expect(events.rows).toEqual([{ payload: { entryId: first.id, kind: "observation" } }]);
    } finally {
      await db.close();
    }
  });
});
