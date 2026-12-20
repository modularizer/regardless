import { afterEach, describe, expect, it, vi } from "vitest";
import { captureSnow, snowCoverSource, snowPoints } from "./snow.js";
import { getSource } from "../weather/upstream.js";
vi.mock("../weather/upstream.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../weather/upstream.js")>()),
  getSource: vi.fn(),
}));

const q = { latitude: 44.05, longitude: -121.31, date: "2025-11-02", timezone: "America/Los_Angeles" };
const body = (hourly: Record<string, unknown>, units = { snow_depth: "m", snow_cover: "%" }) =>
  JSON.stringify({ hourly, hourly_units: units });

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("snow observations and forecasts", () => {
  it("retains zero and genuine coverage, including both repeated local DST hours", () => {
    expect(
      snowPoints(
        body({
          time: ["2025-11-02T06:00", "2025-11-02T08:00", "2025-11-02T09:00", "2025-11-03T07:00", "2025-11-03T08:00"],
          snow_depth: [1, 0, 0.24, null, 1],
          snow_cover: [10, 0, 42, 91, 15],
        }),
        q,
      ),
    ).toEqual([
      { time: "2025-11-02T08:00:00.000Z", depthM: 0, coverPercent: 0 },
      { time: "2025-11-02T09:00:00.000Z", depthM: 0.24, coverPercent: 42 },
      { time: "2025-11-03T07:00:00.000Z", depthM: null, coverPercent: 91 },
    ]);
  });
  it("does not infer cover from depth or snowfall; rejects wrong units/ranges", () => {
    const time = ["2025-11-02T08:00", "2025-11-02T09:00", "bad"];
    const hourly = { time, snow_depth: [0.12, -1, 1], snowfall: [30, 0, 0], snow_cover: [101, -1, 1] };
    expect(snowPoints(body(hourly), q)).toEqual([{ time: "2025-11-02T08:00:00.000Z", depthM: 0.12, coverPercent: null }]);
    expect(snowPoints(body({ ...hourly, snow_cover: [0.12] }, { snow_depth: "cm", snow_cover: "1" }), q)).toEqual([]);
  });
  it("archives exact source payload and queries only supported fields", async () => {
    vi.useFakeTimers({ now: new Date("2025-11-02T18:00:00Z") });
    const payload = body({ time: ["2025-11-02T08:00"], snow_depth: [0.4] });
    vi.mocked(getSource).mockResolvedValue({ body: payload, retrievedAt: "2025-11-02T18:00:00.000Z", expires: 0 });
    expect(await captureSnow(q, 11)).toMatchObject({ id: "snow-cover-depth", body: payload, first: "2025-11-01", last: "2025-11-13" });
    const forecast = vi.mocked(getSource).mock.calls[0]?.[0];
    expect(forecast?.hostname).toBe("api.open-meteo.com");
    expect(forecast?.searchParams.get("hourly")).toBe("snow_depth");
    await expect(captureSnow(q, 12)).rejects.toThrow("Invalid snow request");
  });
  it("uses ERA5-Land for dated historical requests, and fails empty captures", async () => {
    vi.useFakeTimers({ now: new Date("2025-12-01T18:00:00Z") });
    vi.mocked(getSource).mockResolvedValue({ body: body({ time: [] }), retrievedAt: "2025-12-01T18:00:00.000Z", expires: 0 });
    await expect(captureSnow(q)).rejects.toThrow("No snow samples");
    const archive = vi.mocked(getSource).mock.calls[0]?.[0];
    expect(archive?.hostname).toBe("archive-api.open-meteo.com");
    expect(archive?.searchParams.get("models")).toBe("era5_land");
  });
  it("archives independent NASA fractional land cover at its true half-hour timestamps", async () => {
    vi.useFakeTimers({ now: new Date("2025-12-01T18:00:00Z") });
    vi.mocked(getSource).mockImplementation(async (url) => {
      if (url.hostname !== "opendap.nccs.nasa.gov") throw new Error("Depth source offline");
      const first = Date.parse("2025-11-01T00:30:00Z");
      const count = 72;
      const orbitalTimes = Array.from({ length: count }, (_, i) => (first + i * 3_600_000) / 86_400_000 + 719164);
      const rows = orbitalTimes.map((_, i) => `[${i}][0], ${i === 32 ? "0.4162" : i === 33 ? "0.0" : "1.0E15"}`);
      return {
        body: [
          `frsno, [${count}][1][1]`,
          ...rows,
          "",
          `time, [${count}]`,
          orbitalTimes.join(", "),
          "lat, [1]",
          "44.0",
          "lon, [1]",
          "-121.25",
        ].join("\n"),
        retrievedAt: "2025-12-01T17:59:00.000Z",
        expires: 0,
      };
    });
    const captured = await captureSnow(q);
    expect(captured.retrievedAt).toBe("2025-12-01T17:59:00.000Z");
    expect(snowPoints(captured.body, q)).toEqual([
      { time: "2025-11-02T08:30:00.000Z", depthM: null, coverPercent: 41.62, coverSource: snowCoverSource },
      { time: "2025-11-02T09:30:00.000Z", depthM: null, coverPercent: 0, coverSource: snowCoverSource },
    ]);
    expect(vi.mocked(getSource).mock.calls[1]?.[0].search).toMatch(/frsno\[\d+:1:\d+\]\[536\]\[188\]/);
  });
});
