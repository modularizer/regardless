import { describe, expect, it } from "vitest";
import { hourlyEpisodeShapes } from "./weather-episodes.js";

const hour = 3_600_000;
const times = Array.from({ length: 97 }, (_, i) => new Date(Date.UTC(2026, 2, 8) + i * hour).toISOString());
const day = new Map([
  ["2026-03-08", times.slice(0, 23)],
  ["2026-03-09", times.slice(23, 47)],
  ["2026-03-10", times.slice(47, 71)],
  ["2026-03-11", times.slice(71, 95)],
]);
const points = (fn: (i: number) => number | null) => times.map((time, i) => ({ time, value: fn(i) }));
describe("hourly forecast shapes", () => {
  it("distinguishes rapid onset from prolonged rain with the peak at a valid hour", () => {
    const rain = points((i) => (i === 23 ? 0.5 : i === 24 ? 8 : i >= 25 && i < 49 ? 0.7 : 0));
    const wet = hourlyEpisodeShapes(
      day,
      points(() => 10),
      rain,
      [],
    ).find((e) => e.kind === "wet");
    expect(wet).toMatchObject({ start: 22 / 23, peak: 8, peakAt: times[23], hours: 26, form: "sustained" });
    const burst = hourlyEpisodeShapes(
      day,
      [],
      points((i) => (i === 23 ? 0.5 : i === 24 ? 8 : 0)),
      [],
    ).find((e) => e.kind === "wet");
    expect(burst).toMatchObject({ hours: 2, form: "rapid rise", end: 1 + 1 / 24 });
  });
  it("joins hot afternoons, counts active rather than overnight hours, and keeps cold separate", () => {
    const temp = points((i) => ([7, 8, 9, 32, 33, 34, 56, 57, 58].includes(i) ? 34 : i >= 68 ? -5 : 12));
    const episodes = hourlyEpisodeShapes(day, temp, [], []);
    expect(episodes.find((e) => e.kind === "heat")).toMatchObject({ form: "repeated", peak: 34, activeHours: 9, hours: 52 });
    expect(episodes.find((e) => e.kind === "cold")).toMatchObject({ form: "sustained", peak: -5, hours: 27, clipped: true });
  });
  it("takes cloud-band start and end from supplied hourly cloud cover", () => {
    const pts = points(() => 14).map((p, i) => ({ ...p, weather: { cloudPercent: i >= 20 && i < 27 ? 77 : 20 } }));
    expect(hourlyEpisodeShapes(day, pts, [], []).find((e) => e.kind === "cloud")).toMatchObject({
      start: 20 / 23,
      end: 1 + 4 / 24,
      peak: 77,
      hours: 7,
      clipped: false,
    });
  });
  it("separates snow and rain by forecast code and only draws clear sun during daylight", () => {
    const pts = points(() => 8).map((p, i) => ({
      ...p,
      weather: { condition: i === 5 ? ("snow" as const) : i === 18 ? ("rain" as const) : ("clear" as const) },
    }));
    const episodes = hourlyEpisodeShapes(day, pts, [], [], { latitude: 0, longitude: 0 });
    expect(episodes.find((e) => e.kind === "snow")).toMatchObject({ hours: 1, startedAt: times[5] });
    expect(episodes.find((e) => e.kind === "rain")).toMatchObject({ hours: 1, startedAt: times[18] });
    expect(episodes.filter((e) => e.kind === "sun").every((e) => new Date(e.startedAt).getUTCHours() >= 5)).toBe(true);
    expect(episodes.some((e) => e.kind === "sun")).toBe(true);
  });
  it("does not smooth through missing weather and identifies reported thunder and strong gusts", () => {
    const rain = points((i) => (i === 2 || i === 4 ? 2 : i === 3 ? null : 0));
    const temp = points(() => 14).map((p, i) => (i === 4 ? { ...p, weather: { condition: "thunder" as const } } : p));
    const e = hourlyEpisodeShapes(
      day,
      temp,
      rain,
      points((i) => (i === 6 ? 81 : 0)),
    );
    expect(e.filter((x) => x.kind === "wet")).toHaveLength(2);
    expect(e.find((x) => x.kind === "thunder")).toMatchObject({ hours: 1, peak: 1 });
    expect(e.find((x) => x.kind === "wind")).toMatchObject({ hours: 1, peak: 81 });
  });
});
