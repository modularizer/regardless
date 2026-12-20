import { describe, expect, it } from "vitest";
import { dateInZone } from "../weather/model.js";
import { AstronomyInputError, astronomyDayBounds, calculateAstronomyDay, daylightWindows, forecastSkyLight } from "./day.js";
const bend = { latitude: 44.07, longitude: -121.33, timezone: "America/Los_Angeles" };

describe("calculated daily astronomy", () => {
  // US Naval Observatory's Bend page reports 05:24 PDT rise, 20:53 PDT set and 95% waxing gibbous.
  // https://aa.usno.navy.mil/calculated/rstt/oneday?date=2026-06-27&dst=false&label=Bend&lat=44.07&lon=-121.33&submit=Get+Data&tz=-7.00&tz_label=false&tz_sign=1
  it("agrees within a minute with USNO Bend sunrise and sunset and within 1 point for moonlight", () => {
    const day = calculateAstronomyDay({ ...bend, date: "2026-06-27" });
    expect(day).toMatchObject({
      date: "2026-06-27",
      kind: "calculated",
      sunState: "normal",
      moon: {
        at: "2026-06-27T19:00:00.000Z",
        phase: "waxing-gibbous",
      },
    });
    expect(Math.abs(Date.parse(day.sunriseAt ?? "") - Date.parse("2026-06-27T12:24:00Z"))).toBeLessThan(60_000);
    expect(Math.abs(Date.parse(day.sunsetAt ?? "") - Date.parse("2026-06-28T03:53:00Z"))).toBeLessThan(60_000);
    expect(Math.abs(day.moon.illuminationFraction - 0.95)).toBeLessThan(0.01);
  });

  // USNO geocentric fraction of the visible disk at 12 UTC in December 2026.
  // https://aa.usno.navy.mil/calculated/moon/fraction?submit=Get+Data&task=12&tz=0&tz_label=false&tz_sign=1&year=2026
  it("matches full-cycle noon illumination data rather than assuming a fixed lunation", () => {
    const q = { latitude: 0, longitude: 0, timezone: "UTC" };
    for (const [date, phase, fraction] of [
      ["2026-12-09", "new-moon", 0],
      ["2026-12-13", "waxing-crescent", 0.17],
      ["2026-12-16", "first-quarter", 0.43],
      ["2026-12-20", "waxing-gibbous", 0.82],
      ["2026-12-24", "full-moon", 1],
      ["2026-12-27", "waning-gibbous", 0.83],
      ["2026-12-30", "last-quarter", 0.53],
    ] as const) {
      const moon = calculateAstronomyDay({ ...q, date }).moon;
      expect(moon.phase, date).toBe(phase);
      expect(Math.abs(moon.illuminationFraction - fraction), date).toBeLessThan(0.011);
    }
  });

  it("uses selected local civil dates across DST and the International Date Line", () => {
    for (const [date, noon] of [
      ["2026-03-08", "19:00"],
      ["2026-11-01", "20:00"],
    ]) {
      if (!date || !noon) throw new Error("Invalid fixture");
      const day = calculateAstronomyDay({ ...bend, date });
      expect(day.moon.at).toBe(date + "T" + noon + ":00.000Z");
      expect(dateInZone(day.sunriseAt ?? "", bend.timezone)).toBe(date);
      expect(dateInZone(day.sunsetAt ?? "", bend.timezone)).toBe(date);
      expect(day.sunsetAt?.slice(0, 10)).not.toBe(date);
    }
    const eastern = calculateAstronomyDay({ latitude: 1.87, longitude: -157.4, timezone: "Pacific/Kiritimati", date: "2026-12-08" });
    expect(eastern.moon.at).toBe("2026-12-07T22:00:00.000Z");
    expect(eastern.sunriseAt?.slice(0, 10)).toBe("2026-12-07");
    expect(dateInZone(eastern.sunriseAt ?? "", eastern.timezone)).toBe(eastern.date);
  });

  it("distinguishes continuous daylight and darkness from missing data", () => {
    const place = { latitude: 69.6492, longitude: 18.9553, timezone: "Europe/Oslo" };
    expect(calculateAstronomyDay({ ...place, date: "2026-06-21" })).toMatchObject({
      sunriseAt: null,
      sunsetAt: null,
      sunState: "polar-day",
    });
    expect(calculateAstronomyDay({ ...place, date: "2026-12-21" })).toMatchObject({
      sunriseAt: null,
      sunsetAt: null,
      sunState: "polar-night",
    });
  });
  it("rejects impossible or skipped civil dates rather than shifting them", () => {
    expect(() => calculateAstronomyDay({ ...bend, date: "2026-02-29" })).toThrow(AstronomyInputError);
    expect(() => calculateAstronomyDay({ ...bend, timezone: "example/test", date: "2026-06-27" })).toThrow("IANA");
    expect(() => calculateAstronomyDay({ latitude: -13.83, longitude: -171.76, timezone: "Pacific/Apia", date: "2011-12-30" })).toThrow(
      "did not exist",
    );
  });
});

it("bounds saved outlooks by the 23- or 25-hour local day", () => {
  const zone = "America/Los_Angeles";
  const spring = astronomyDayBounds("2026-03-08", zone);
  const fall = astronomyDayBounds("2026-11-01", zone);
  expect((spring.to - spring.from) / 3600000).toBe(23);
  expect((fall.to - fall.from) / 3600000).toBe(25);
});

it("keeps lunar horizon events within the selected civil date, including DST and no-event days", () => {
  const place = { latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles" };
  const december = calculateAstronomyDay({ ...place, date: "2026-12-17" });
  expect(Date.parse(december.moonsetAt!)).toBeLessThan(Date.parse(december.moonriseAt!));
  for (const at of [december.moonriseAt, december.moonsetAt]) {
    expect(at && dateInZone(at, place.timezone)).toBe("2026-12-17");
  }
  const spring = calculateAstronomyDay({ ...place, date: "2026-03-08" });
  expect(spring.moonriseAt).toBeNull();
  expect(spring.moonsetAt && dateInZone(spring.moonsetAt, place.timezone)).toBe("2026-03-08");
});

it("exports sunlight windows in local chart coordinates, including polar day and polar night", () => {
  const [bendDay] = daylightWindows({ ...bend, date: "2026-06-27" });
  expect(bendDay!.from).toBeCloseTo(5.4 / 24, 3);
  expect(bendDay!.to).toBeCloseTo((20 + 53 / 60) / 24, 3);
  const tromso = { latitude: 69.65, longitude: 18.96, timezone: "Europe/Oslo" };
  expect(daylightWindows({ ...tromso, date: "2026-06-27" })).toEqual([{ from: 0, to: 1 }]);
  expect(daylightWindows({ ...tromso, date: "2026-12-21" })).toEqual([]);
});

it("exports phase and both visible moon intervals when the Moon sets shortly after midnight", () => {
  const light = forecastSkyLight({ ...bend, date: "2026-12-17" });
  expect(light.moonlight).toHaveLength(2);
  expect(light.moonlight[0]!.from).toBe(0);
  expect(light.moonlight[0]!.to).toBeCloseTo((8 / 60) / 24, 3);
  expect(light.moonlight[1]!.from).toBeCloseTo((12 + 9 / 60) / 24, 3);
  expect(light.moonlight[1]!.to).toBe(1);
  expect(light.moonlight[1]!.illuminationFraction).toBeCloseTo(0.562, 2);
});

it("samples continuous phases at the plotted local hours and tracks actual elapsed days from full", () => {
  const first = forecastSkyLight({ ...bend, date: "2026-12-17" }).moonPhases;
  const next = forecastSkyLight({ ...bend, date: "2026-12-18" }).moonPhases;
  expect(first).toHaveLength(25);
  expect(first[0]?.[0]).toBe(0);
  expect(first.at(-1)?.[0]).toBe(1);
  expect(first[20]![3]).toBeGreaterThan(first[12]![3]);
  expect(first[12]![3]).toBeCloseTo(calculateAstronomyDay({ ...bend, date: "2026-12-17" }).moon.illuminationFraction, 6);
  expect(next[0]![4]).toBe(first[0]![4]);
  expect((first[0]![1] - first[0]![4]!) / 86_400_000).toBeGreaterThan(20);
  expect((next[0]![1] - first[0]![1]) / 86_400_000).toBe(1);
  const full = forecastSkyLight({ ...bend, date: "2026-12-23" }).moonPhases;
  expect(full.some((sample, index) => index > 0 && sample[4] !== full[index - 1]![4])).toBe(true);
});

it("calculates civil twilight outside the horizon crossings on the same local day", () => {
  const day = calculateAstronomyDay({ latitude: 44.06, longitude: -121.32, timezone: "America/Los_Angeles", date: "2026-12-20" });
  expect(Date.parse(day.civilDawnAt ?? "") < Date.parse(day.sunriseAt ?? "")).toBe(true);
  expect(Date.parse(day.civilDuskAt ?? "") > Date.parse(day.sunsetAt ?? "")).toBe(true);
  expect(day.sunUpAtStart).toBe(false);
  expect(day.civilLightAtStart).toBe(false);
  expect(day.dayStartAt).toBe("2026-12-20T08:00:00.000Z");
});
