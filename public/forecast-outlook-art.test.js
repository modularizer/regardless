import { outlookAtmosphere, outlookFadeStops, outlookRenderSize, outlookWind, outlookWindMarkCount } from "./outlook-desktop.js";
import { describe, expect, it } from "vitest";
import { outlookCloudBands, outlookUnlitCloudJoins, outlookCloudCover, outlookNightLighting, outlookHourAt, outlookMoonPhaseAt, outlookMoonlight, outlookPrecipitation, outlookPrecipitationSpan, outlookSnowOnGround, outlookSkyColor, outlookUntimedPrecipitation, outlookSunlight, outlookSunOpening, outlookSunOpenings, outlookTerrainProjection } from "./forecast-weather-art.js";

describe("Latest outlook artwork", () => {
  it("runs from midnight to end of day across the date column", () => {
    expect([0, 0.25, 0.5, 0.75, 1].map(outlookHourAt)).toEqual([0, 6, 12, 18, 23]);
  });
  it("keeps morning rain and evening snow in different horizontal bands", () => {
    const day = {
      stormTiming: [
        { kind: "rain", from: 0.25, to: 0.5 },
        { kind: "snow", from: 0.75, to: 1 },
      ],
    };
    const hours = Array.from({ length: 25 }, () => ({ condition: "rain" }));
    expect([0.2, 0.25, 0.5, 0.75].map((x) => outlookPrecipitation(day, hours, x))).toEqual([null, "rain", null, "snow"]);
  });
  it("uses the provider's ending-hour code, and never assumes rain from a daily icon", () => {
    const hours = Array(25);
    hours[7] = { condition: "rain" };
    expect(outlookPrecipitation({ condition: "rain" }, hours, 6.5 / 24)).toBe("rain");
    expect(outlookPrecipitation({ condition: "rain" }, hours, 7.5 / 24)).toBe(null);
  });
});

describe("Forecast-driven scene layers", () => {
  it("keeps the same terrain aspect ratio in displayed pixels at both breakpoints", () => {
    for (const [cssX, cssY] of [[0.82, 1.19], [1.92, 1.45]]) {
      const [w, h] = [960, 640];
      const plate = outlookTerrainProjection(112, 560, 39, cssX / cssY, w, h, 0.17, 312);
      expect((plate.width * cssX) / (plate.height * cssY)).toBeCloseTo(w / h);
      expect(plate.top + plate.height).toBeGreaterThanOrEqual(312);
      expect(plate.left + plate.width).toBeCloseTo(560);
    }
  });

  it("gives even a narrow timed shower a cloud, but leaves sunny gaps and impossible positions alone", () => {
    const dry = { kind: null, cover: 0.18 };
    const cloud = { kind: null, cover: 0.83 };
    const rain = { kind: "rain", cover: 0.18 };
    expect(outlookCloudBands([cloud, cloud, dry, rain, dry, cloud], (x) => x !== 0)).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  it("paints increasing and melting ground snow from hourly depth, including the next midnight", () => {
    const hours = [];
    hours[17] = { snowDepthMm: 0 };
    hours[18] = { snowDepthMm: 20 };
    hours[23] = { snowDepthMm: 10 };
    hours[24] = { snowDepthMm: 0 };
    expect(outlookSnowOnGround({}, hours, 17.5 / 24)).toBe(10);
    expect(outlookSnowOnGround({}, hours, 23.5 / 24)).toBe(5);
  });

  it("does not equate falling snow with sticking; estimates timing only from a positive daily ground gain and timed snow", () => {
    const stormTiming = [{ kind: "rain", from: 0.25, to: 0.40 }, { kind: "snow", from: 0.5, to: 0.75 }];
    expect(outlookSnowOnGround({ stormTiming, snowAccumulationMm: 0 }, [], 0.625)).toBeNull();
    expect(outlookSnowOnGround({ stormTiming, snowfallCm: 8 }, [], 0.625)).toBeNull();
    expect(outlookSnowOnGround({ stormTiming, snowAccumulationMm: 30 }, [], 0.45)).toBe(0);
    expect(outlookSnowOnGround({ stormTiming, snowAccumulationMm: 30 }, [], 0.625)).toBe(15);
    expect(outlookSnowOnGround({ stormTiming, snowAccumulationMm: 30 }, [], 0.8)).toBe(30);
  });
});

  it("adds sunlight only in clear daylight, with less at the edges and none through precipitation", () => {
    const day = { daylight: [{ from: 0.31, to: 0.70 }] };
    expect(outlookSunlight(day, 0.505, 0.10, null)).toBeCloseTo(1);
    expect(outlookSunlight(day, 0.33, 0.10, null)).toBeLessThan(0.4);
    expect(outlookSunlight(day, 0.2, 0.10, null)).toBe(0);
    expect(outlookSunlight(day, 0.51, 0.91, null)).toBe(0);
    expect(outlookSunlight(day, 0.51, 0.10, "rain")).toBe(0);
    expect(outlookSunlight({}, 0.51, 0.10, null)).toBe(0);
  });

it("places at most one sun in the strongest visible opening, not one per clear day", () => {
  const counts = [[10, 0.9], [3, 0], [12, 0.9], [3, 0], [10, 0.76]];
  const profiles = counts.flatMap(([n, sunlight]) => Array.from({ length: n }, () => ({ sunlight })));
  expect(outlookSunOpening(profiles, () => true)).toMatchObject({ from: 13, to: 25 });
  expect(outlookSunOpening(profiles, () => true, 25.2, 37.8)).toMatchObject({ from: 28, to: 37 });
  expect(outlookSunOpening(profiles, (x) => x < 11)).toMatchObject({ from: 0, to: 10 });
  expect(outlookSunOpening(profiles, () => false)).toBeNull();
});

it("continues precipitation in front of the terrain without entering the grid", () => {
  expect(outlookPrecipitationSpan(22, 72, 150, 72, false)).toEqual({ from: 22, to: 72 });
  expect(outlookPrecipitationSpan(22, 72, 150, 72, true)).toEqual({ from: 64, to: 149 });
  expect(outlookPrecipitationSpan(22, 150, 150, undefined, true)).toBeNull();
  expect(outlookPrecipitationSpan(22, 148, 150, 148, true)).toBeNull();
});

it("never paints sun and clouds for the same forecast slice", () => {
  const day = { daylight: [{ from: 0.3, to: 0.7 }] };
  for (const cover of [0.10, 0.47, 0.49, 0.52, 0.95]) {
    expect(outlookCloudCover(cover, null)).toBe(outlookSunlight(day, 0.5, cover, null) === 0);
  }
  expect(outlookCloudCover(0.1, null)).toBe(false);
  expect(outlookSunlight(day, 0.1, 0.1, null)).toBe(0);
  expect(outlookCloudCover(0.1, "rain")).toBe(true);
});

it("renders separate beams on either side of a cloudy or nighttime gap", () => {
  const profiles = [0.6, 0.8, 0.8, 0, 0, 0, 0.7, 0.8, 0.9, 0].map(sunlight => ({ sunlight }));
  const openings = outlookSunOpenings(profiles, () => true);
  expect(openings.map(({ from, to }) => [from, to])).toEqual([[0, 3], [6, 9]]);
  expect(outlookSunOpening(profiles, () => true)).toMatchObject({ from: 6, to: 9 });
});

it("uses the illuminated fraction and forecast clouds to dim white moonlight", () => {
  const day = (illuminationFraction) => ({ moonlight: [{ from: 0.7, to: 1, illuminationFraction, phaseAngleDegrees: 90 }] });
  const full = outlookMoonlight(day(1), 0.8, 0.10, null, true);
  const quarter = outlookMoonlight(day(0.5), 0.8, 0.10, null, true);
  const partlyCloudy = outlookMoonlight(day(1), 0.8, 0.43, null, true);
  expect(full.brightness).toBeCloseTo(1);
  expect(quarter.brightness).toBeLessThan(full.brightness);
  expect(partlyCloudy.brightness).toBeLessThan(full.brightness);
  expect(outlookMoonlight(day(1), 0.8, 0.91, null, true)).toBeNull();
  expect(outlookMoonlight(day(1), 0.8, 0.19, "snow", true)).toBeNull();
  expect(outlookMoonlight(day(1), 0.8, 0.1, null, false)).toBeNull();
  expect(outlookMoonlight(day(1), 0.6, 0.1, null, true)).toBeNull();
  expect(outlookMoonlight(day(0), 0.8, 0.1, null, true)).toBeNull();
});

it("uses the phase at the Moon's plotted time and interpolates across new Moon without flipping sides", () => {
  const day = {
    moonlight: [{ from: 0.65, to: 1, illuminationFraction: 0.52, phaseAngleDegrees: 91 }],
    moonPhases: [[0.5, 1_000_000_000, 95, 0.56, 500_000_000], [1, 1_043_200_000, 101, 0.64, 500_000_000]],
  };
  const moon = outlookMoonlight(day, 0.75, 0.1, null, true);
  expect(moon.illuminationFraction).toBeCloseTo(0.6);
  expect(moon.phaseAngleDegrees).toBeCloseTo(98);
  expect(outlookMoonPhaseAt(day.moonPhases, 0.75).daysSinceFullMoon).toBeCloseTo(521.6 / 86.4);
  expect(outlookMoonPhaseAt([[0, 1, 359.9, 0.1, null], [1, 2, 0.1, 0.1, null]], 0.5).phaseAngleDegrees).toBeCloseTo(0);
});

it("lightens the sky blue for clear daylight and retains the navy palette for clouds and night", () => {
  const overcast = outlookSkyColor(0.2, 10, 1, 0);
  const sunny = outlookSkyColor(0.2, 10, 1, 1);
  const night = outlookSkyColor(0.2, 10, 0, 0);
  expect(sunny[2] - overcast[2]).toBeGreaterThan(65);
  expect(sunny[1] - overcast[1]).toBeGreaterThan(45);
  expect(sunny[2]).toBeGreaterThan(sunny[1]);
  expect(night[2]).toBeLessThan(overcast[2]);
});

it("keeps untimed daily rain visible without inventing an onset", () => {
  const rainy = { condition: "rain", rainMm: 4.2 };
  const dryCodes = Array.from({ length: 25 }, () => ({ condition: "clear", precipitationMm: 0 }));
  expect(outlookUntimedPrecipitation(rainy, dryCodes)).toBe("rain");
  expect(outlookPrecipitation(rainy, dryCodes, 0.5)).toBeNull();
  dryCodes[13].precipitationMm = 0.3;
  expect(outlookUntimedPrecipitation(rainy, dryCodes)).toBeNull();
  expect(outlookPrecipitation(rainy, dryCodes, 12.5 / 24)).toBe("rain");
  expect(outlookUntimedPrecipitation({ condition: "snow", snowfallCm: 4 }, [])).toBe("snow");
  expect(outlookUntimedPrecipitation({ condition: "clear", rainMm: 0 }, [])).toBeNull();
});

it("draws desktop scenery at display density without oversizing the backing surface", () => {
  expect(outlookRenderSize(1029, 522)).toEqual({ width: 1029, height: 522 });
  expect(outlookRenderSize(960, 510, 3)).toEqual({ width: 1920, height: 1020 });
  expect(outlookRenderSize(2400, 1200, 3)).toEqual({ width: 2048, height: 1024 });
});

it("lowers the wide-screen horizon without warping the landscape or leaving it short", () => {
  const compact = outlookTerrainProjection(112, 560, 39, 1.65, 960, 640, 0.17, 312);
  const wide = outlookTerrainProjection(112, 560, 39, 1.65, 960, 640, 0.17, 312, true);
  expect(wide.top + wide.height * 0.17).toBeGreaterThan(compact.top + compact.height * 0.17);
  expect(wide.width * 1.65 / wide.height).toBeCloseTo(1.5);
  expect(wide.top + wide.height).toBeGreaterThanOrEqual(312);
});

it("keeps the card itself visible above the illustration and fades smoothly into it", () => {
  for (const height of [80, 320, 522]) {
    for (const spacious of [false, true]) {
      const stops = outlookFadeStops(height, spacious);
      expect(stops[0]).toEqual([0, 0]);
      expect(stops[1][0]).toBeGreaterThan(0);
      expect(stops[1][1]).toBe(0);
      expect(stops[2][0]).toBeGreaterThan(stops[1][0]);
      expect(stops[3][1]).toBe(1);
    }
  }
});

it("uses translucent clouds and a lighter clear stretch rather than an opaque sky panel", () => {
  const cloud = outlookAtmosphere(0.3, 1, 1, 0);
  const clear = outlookAtmosphere(0.45, 0.1, 1, 1);
  const night = outlookAtmosphere(0, 0.8, 0, 0);
  expect(clear[2]).toBeGreaterThan(cloud[2]);
  expect(clear[3]).toBeLessThan(100);
  expect(cloud[3]).toBeLessThan(50);
  expect(night[3]).toBeLessThan(cloud[3]);
});


it("shows rain only when snowfall is zero and rain is the only timed event", () => {
  const day = { condition: "heavySnow", rainMm: 2.8, snowfallCm: 0, snowAccumulationMm: 0,
    stormTiming: [{ kind: "rain", from: 10 / 24, to: 13 / 24 }] };
  expect(outlookPrecipitation(day, [], 11 / 24)).toBe("rain");
  expect(outlookUntimedPrecipitation(day, [])).toBeNull();
  expect(outlookUntimedPrecipitation({ ...day, snowfallCm: 1.8 }, [])).toBe("snow");
});

it("uses hourly wind strength, credible gusts, and the reported direction", () => {
  expect(outlookWind({ windKmh: 16 })).toBeNull();
  expect(outlookWind({ windKmh: 20, gustKmh: 25 }).kick).toBe(0);
  expect(outlookWind({ windKmh: 20, gustKmh: 50, windFromDegrees: 270 })).toMatchObject({ side: 1 });
  expect(outlookWind({ windKmh: 20, gustKmh: 50, windFromDegrees: 270 }).kick).toBeGreaterThan(0.5);
  expect(outlookWind({ windKmh: 30, windFromDegrees: 90 }).side).toBe(-1);
});


it("draws more wind streaks in the same time span when sustained wind strengthens", () => {
  const light = outlookWind({ windKmh: 20 });
  const strong = outlookWind({ windKmh: 52 });
  expect(outlookWindMarkCount(56, strong.intensity)).toBeGreaterThan(outlookWindMarkCount(56, light.intensity));
});


it("joins unlit gaps between banks but keeps actual light and unknown sky unobscured", () => {
  const light = { knownSky: true, sunlight: 0.8 };
  const dark = { knownSky: true, night: true };
  const moon = { knownSky: true, moon: { brightness: 0.2 } };
  const banks = [[0, 2], [4, 6]];
  expect(outlookUnlitCloudJoins([dark,dark,dark,dark,dark,dark], banks, () => true)).toEqual([[0, 6]]);
  expect(outlookUnlitCloudJoins([dark,dark,light,dark,dark,dark], banks, () => true)).toEqual([]);
  expect(outlookUnlitCloudJoins([dark,dark,moon,dark,dark,dark], banks, () => true)).toEqual([]);
  expect(outlookUnlitCloudJoins([dark,dark,{},dark,dark,dark], banks, () => true)).toEqual([]);
});

it("fills open-ended dark sky with clouds and beams every moonlit opening", () => {
  const night = { night: true, knownSky: true, cover: .1 };
  const lit = { ...night, moon: { brightness: .35 } };
  const overcast = { ...lit, cover: .83 };
  const daylight = { ...night, night: false };
  const samples = [night, night, lit, lit, overcast, lit, lit, night, daylight, night, { ...night, knownSky: false }];
  const plan = outlookNightLighting(samples, (x) => x !== 9, () => true);
  expect(plan.openings.map(({ from, to }) => [from, to])).toEqual([[2, 4], [5, 7]]);
  expect(plan.cloud).toEqual([[0, 2], [7, 8]]);
  expect(outlookNightLighting(samples, () => true, () => false).openings).toEqual([]);
});
