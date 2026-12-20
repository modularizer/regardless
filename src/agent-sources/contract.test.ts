import { describe, expect, it } from "vitest";
import { createCaptureTask, parseCaptureResult, parseCaptureTask, parseSourceRegistry } from "./contract.js";

const source = {
  id: "fixture",
  label: "Fixture forecast",
  kind: "published-forecast",
  mode: "browser",
  policy: "review",
  origin: "https://example.com",
  url: "https://example.com/bend",
  cadenceMinutes: 60,
} as const;
const location = { label: "Bend", latitude: 44.0582, longitude: -121.3153 };
const task = createCaptureTask(source, { id: "job-42", location, requestedAt: "2026-12-16T00:00:00Z" });
const result = {
  version: 1,
  kind: "published-forecast",
  taskId: task.id,
  sourceId: source.id,
  location,
  observedUrl: source.url,
  capturedAt: "2026-12-16T00:03:00Z",
  rows: [{ validAt: "2026-12-17T00:00:00Z", temperatureC: 1, precipitationProbabilityPct: 0 }],
};
describe("agent capture contract", () => {
  it("round trips validated requests and preserves zero measurements", () => {
    expect(parseSourceRegistry([source])).toEqual([source]);
    expect(parseCaptureTask(JSON.parse(JSON.stringify(task)))).toEqual(task);
    expect(parseCaptureResult(result, task)).toMatchObject({ rows: [{ precipitationProbabilityPct: 0 }] });
  });
  it("keeps published calendar-day highs and lows separate from hourly readings", () => {
    const daily = [{ date: "2026-12-17", highC: 4, lowC: 0, precipitationProbabilityPct: 0 }];
    expect(parseCaptureResult({ ...result, daily, rows: [] }, task)).toMatchObject({ daily, rows: [] });
    for (const bad of [
      [{ date: "2026-12-17", highC: 0, lowC: 4 }],
      [{ date: "2026-02-30", highC: 0 }],
      [{ date: "2027-04-02", highC: 0 }],
      [
        { date: "2026-12-17", highC: 0 },
        { date: "2026-12-17", highC: 1 },
      ],
    ])
      expect(() => parseCaptureResult({ ...result, daily: bad, rows: [] }, task)).toThrow();
  });
  it("rejects registry escape hatches", () => {
    for (const bad of [
      { ...source, origin: "http://example.com" },
      { ...source, url: "https://example.com.evil.net/bend" },
      { ...source, origin: "https://127.0.0.1", url: "https://127.0.0.1" },
      { ...source, origin: "https://example.com:8080", url: "https://example.com:8080" },
      { ...source, url: "https://u:p@example.com/bend" },
      { ...source, cadenceMinutes: 0 },
      { ...source, policy: "manual" },
      { ...source, script: "some code" },
    ])
      expect(() => parseSourceRegistry([bad])).toThrow();
    expect(() => parseSourceRegistry([source, source])).toThrow();
  });
  it("rejects unrelated, fabricated chronology, or invalid schema results", () => {
    for (const bad of [
      { ...result, observedUrl: "https://different.example.org" },
      { ...result, location: { ...location, latitude: 0 } },
      { ...result, taskId: "other" },
      { ...result, sourceId: "other" },
      { ...result, capturedAt: "2026-12-15T23:59:59Z" },
      { ...result, capturedAt: "2026-12-17T00:03:00Z" },
      { ...result, issuedAt: "2026-12-16T00:04:00Z" },
      { ...result, rows: [{ validAt: "2026-02-30T00:00:00Z", temperatureC: 0 }] },
      { ...result, rows: [{ validAt: "2026-12-17T00:00:00+00:00", temperatureC: 0 }] },
      { ...result, rows: [{ validAt: "2026-12-17T00:00:00Z", temperatureC: NaN }] },
      { ...result, rows: [...result.rows, ...result.rows] },
      { ...result, rows: [] },
      { ...result, rows: [{ validAt: "2026-12-17T00:00:00Z" }] },
      { ...result, html: "<b>bad</b>" },
    ])
      expect(() => parseCaptureResult(bad, task)).toThrow();
  });
  it("requires a plain image basename for webcam submissions", () => {
    const webcam = createCaptureTask({ ...source, kind: "webcam" }, task);
    const { rows: _rows, ...base } = result;
    const image = { ...base, kind: "webcam", imageFile: "frame.jpg" };
    expect(parseCaptureResult(image, webcam)).toMatchObject({ imageFile: "frame.jpg" });
    for (const imageFile of ["../frame.jpg", "test/frame.jpg", "/frame.png", "frame.svg", "frame.jpg.exe"])
      expect(() => parseCaptureResult({ ...image, imageFile }, webcam)).toThrow();
  });
});
