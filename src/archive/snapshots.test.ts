/** Tests for reproducible capture fingerprints without pretending fixtures are live. */
import { describe, expect, it } from "vitest";
import { captureRecord, locationKey } from "./snapshots.js";

const at = "2026-07-14T15:30:00.000Z";
const hourly = { time: ["2026-07-14T12:00"], temperature_2m_gfs_seamless: [24] };
describe("local archive identity", () => {
  it("does not treat a response generation-time change as new forecast data", () => {
    const one = captureRecord(JSON.stringify({ latitude: 44.1, hourly, generationtime_ms: 2 }), at);
    const two = captureRecord(JSON.stringify({ hourly, generationtime_ms: 4, latitude: 44.1 }), at);
    expect(one.sourceSha).not.toBe(two.sourceSha);
    expect(one.forecastSha).toBe(two.forecastSha);
    expect(one.first).toBe("2026-07-14T12:00:00.000Z");
  });
  it("retains corrected weather values as a distinct forecast and rejects empty or unparseable responses", () => {
    const original = captureRecord(JSON.stringify({ hourly }), at);
    const revised = captureRecord(JSON.stringify({ hourly: { ...hourly, temperature_2m_gfs_seamless: [22] } }), at);
    expect(original.forecastSha).not.toBe(revised.forecastSha);
    expect(() => captureRecord("{}", at)).toThrow("No valid forecast");
    expect(() => captureRecord(JSON.stringify({ hourly }), "invalid")).toThrow("No valid forecast");
  });
  it("fingerprints the model-derived feels-like series independently of air temperature", () => {
    const one = captureRecord(JSON.stringify({ hourly: { ...hourly, apparent_temperature_gfs_seamless: [0] } }), at);
    const two = captureRecord(JSON.stringify({ hourly: { ...hourly, apparent_temperature_gfs_seamless: [-1] } }), at);
    expect(one.forecastSha).not.toBe(two.forecastSha);
  });
  it("normalizes search and watch coordinates to the same key", () => {
    expect(locationKey({ latitude: 44.05817, longitude: -121.31531 })).toBe("44.0582,-121.3153");
    expect(locationKey({ latitude: 0.00001, longitude: -0.00001 })).toBe("0.0000,0.0000");
    expect(() => locationKey({ latitude: 94, longitude: -121.3 })).toThrow("Invalid capture coordinates");
  });
});
