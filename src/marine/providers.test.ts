import { describe, expect, it } from "vitest";
import { classifyShoreWind, getMarineForecast, getNoaaMarineSeries, parseMarineForecast, parseNoaaMarine } from "./providers.js";

const place = { latitude: 44.62, longitude: -124.24 };
const date = "2026-12-16";
const station = { id: "9435380", name: "South Beach", lat: "44.6254", lon: "-124.0449" };
const reply = (data: unknown) => ({ retrievedAt: "2026-12-16T22:56:00.000Z", body: JSON.stringify(data) });

describe("marine providers", () => {
  const model = () => ({
    latitude: 44.625,
    longitude: -124.20833,
    utc_offset_seconds: 0,
    hourly_units: {
      wave_height: "m",
      wave_direction: "°",
      wave_period: "s",
      sea_level_height_msl: "m",
      sea_surface_temperature: "°C",
      swell_wave_height: "ft",
    },
    hourly: {
      time: ["2026-12-16T00:00", "2026-12-16T01:00"],
      wave_height: [0, 1.4],
      wave_direction: [360, -1],
      wave_period: [null, 6.25],
      sea_level_height_msl: [-0.5, null],
      sea_surface_temperature: [13, null],
      swell_wave_height: [2, 2],
    },
  });
  it("keeps zeros and negative modeled sea level without inventing missing fields or units", async () => {
    const response = reply(model()),
      out = await parseMarineForecast(response, place);
    expect(out.series).toMatchObject({
      kind: "forecast",
      source: "open-meteo-marine",
      datum: "global-mean-sea-level",
      issuedAt: null,
      requestedLocation: place,
      readings: [
        { validAt: "2026-12-16T00:00:00.000Z", waveHeightM: 0, waveFromDegrees: 0, seaLevelHeightM: -0.5, seaSurfaceTemperatureC: 13 },
        { validAt: "2026-12-16T01:00:00.000Z", waveHeightM: 1.4, wavePeriodS: 6.25 },
      ],
    });
    expect(out.series.readings[0]).not.toHaveProperty("swellHeightM");
    expect(out.series.readings[0]).not.toHaveProperty("wavePeriodS");
    expect(out.series.readings[1]).not.toHaveProperty("waveFromDegrees");
    expect(out.series.readings[1]).not.toHaveProperty("tideHeightM");
    expect(out.capture).toMatchObject({ ...response, normalizationVersion: 1, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });
  it("only accepts nearby grid cells and valid UTC metadata", async () => {
    await expect(parseMarineForecast(reply(model()), { latitude: 44.058, longitude: -121.31 })).rejects.toThrow("100 km");
    await expect(parseMarineForecast(reply({ ...model(), utc_offset_seconds: -28800 }), place)).rejects.toThrow("UTC grid");
  });
  it("makes safe, bounded marine requests with sea-grid selection", async () => {
    await expect(
      getMarineForecast({ ...place, days: 17 }, async () => {
        throw new Error("unexpected fetch");
      }),
    ).rejects.toThrow("1 to 16");
    await getMarineForecast(place, async (url) => {
      expect(url.origin).toBe("https://marine-api.open-meteo.com");
      expect(url.searchParams.get("cell_selection")).toBe("sea");
      expect(url.searchParams.get("forecast_days")).toBe("7");
      return reply(model());
    });
  });
  it("distinguishes MLLW observed level from predicted tides and preserves QA", async () => {
    const res = reply({
      metadata: station,
      data: [
        { t: date + " 12:00", v: "-0.7", q: "p" },
        { t: date + " 12:06", v: "0.0", q: "v" },
        { t: date + " 12:12", v: "", q: "v" },
        { t: "2026-12-17 00:00", v: "0.1", q: "v" },
      ],
    });
    const { series } = await parseNoaaMarine(res, { station: station.id, product: "water_level", date });
    expect(series).toMatchObject({
      kind: "observed",
      source: "noaa-coops",
      datum: "MLLW",
      station: { id: station.id },
      location: { latitude: 44.6254, longitude: -124.0449 },
      readings: [
        { validAt: date + "T12:00:00.000Z", seaLevelHeightM: -0.7, quality: "provisional" },
        { validAt: date + "T12:06:00.000Z", seaLevelHeightM: 0, quality: "verified" },
      ],
    });
    expect(series.readings[0]).not.toHaveProperty("tideHeightM");
    const temp = (await parseNoaaMarine(reply({ metadata: station, data: [{ t: date + " 12:00", v: "12.9" }] }), {
      station: station.id,
      product: "water_temperature",
      date,
    })).series;
    expect(temp).not.toHaveProperty("datum");
    expect(temp.readings[0]).toMatchObject({ waterTemperatureC: 12.9, quality: "reported" });
  });
  it("looks up the station for prediction feeds and ignores absent/inconsistent identity", async () => {
    const paths: string[] = [];
    const predicted = await getNoaaMarineSeries({ station: station.id, product: "predictions", date }, async (url) => {
      paths.push(url.pathname);
      if (url.pathname.endsWith(".json")) return reply({ stations: [{ ...station, lon: undefined, lng: station.lon }] });
      expect(url.searchParams.get("datum")).toBe("MLLW");
      expect(url.searchParams.get("interval")).toBe("hilo");
      return reply({ predictions: [{ t: date + " 12:01", v: "1.8", type: "H" }] });
    });
    expect(paths).toEqual(["/api/prod/datagetter", "/mdapi/prod/webapi/stations/9435380.json"]);
    expect(predicted.series).toMatchObject({
      kind: "forecast",
      product: "predictions",
      readings: [{ tideHeightM: 1.8, tideStage: "high" }],
    });
    expect(predicted.series.readings[0]).not.toHaveProperty("quality");
    await expect(
      parseNoaaMarine(reply({ metadata: { ...station, id: "0000000" }, data: [] }), { station: station.id, product: "water_level", date }),
    ).rejects.toThrow("no usable data");
  });
  it("interprets wind from the sea as onshore, including bearings crossing north", () => {
    const wind = (fromDegrees: number, seaFacingDegrees: number, speedKmh = 12) =>
      classifyShoreWind({ fromDegrees, seaFacingDegrees, speedKmh });
    expect(wind(5, 350)).toBe("onshore");
    expect(wind(90, 270)).toBe("offshore");
    expect(wind(180, 270)).toBe("cross-shore");
    expect(wind(270, 270, 0)).toBe("calm");
    expect(wind(NaN, 270)).toBe(null);
  });
});
