/** Tests for source-provenance of weather icon inputs. */
import { describe, expect, it } from "vitest";
import { metCondition, wmoCondition } from "./conditions.js";
import { parseHourly } from "./providers.js";
describe("weather recap codes", () => {
  it("distinguishes precipitation families and never treats an unknown code as clear", () => {
    expect([0, 45, 48, 56, 67, 77, 80, 86, 95, 99, 999, null].map(wmoCondition)).toEqual([
      "clear",
      "fog",
      "rimeFog",
      "freezingDrizzle",
      "freezingRain",
      "snowGrains",
      "showers",
      "snowShowers",
      "thunder",
      "hail",
      undefined,
      undefined,
    ]);
  });
  it("uses provider day/night and maps documented symbol spellings", () => {
    expect(metCondition("clearsky_night")).toBe("night");
    expect(metCondition("lightssleetshowersandthunder_day")).toBe("thunderSleet");
    expect(metCondition("heavysnow_night")).toBe("heavySnow");
    expect(metCondition("not-a-provider-value")).toBeUndefined();
  });
  it("maps every documented code and symbol, and nothing else", () => {
    const codes = {
      1: "mostlyClear",
      2: "partlyCloudy",
      3: "overcast",
      51: "drizzle",
      61: "rain",
      65: "heavyRain",
      71: "snow",
      75: "heavySnow",
    };
    for (const [code, name] of Object.entries(codes)) expect(wmoCondition(Number(code))).toBe(name);
    expect([wmoCondition(1.5), wmoCondition("1"), metCondition(1), metCondition("")]).toEqual([undefined, undefined, undefined, undefined]);
    const symbols = {
      clearsky_day: "clear",
      fair_day: "mostlyClear",
      fair_polartwilight: "partlyCloudyNight",
      partlycloudy_day: "partlyCloudy",
      partlycloudy_night: "partlyCloudyNight",
      cloudy: "overcast",
      fog: "fog",
      rain: "rain",
      heavyrain: "heavyRain",
      rainshowers_day: "showers",
      rainandthunder: "thunder",
      sleet: "sleet",
      snow: "snow",
      snowshowers_day: "snowShowers",
      lightssnowshowersandthunder_day: "thunderSnow",
    };
    for (const [symbol, name] of Object.entries(symbols)) expect(metCondition(symbol)).toBe(name);
  });
  it("keeps precipitation, wind and cloud cover attached to the same lead and source", () => {
    const hourly = {
      time: ["2026-07-15T19:00"],
      temperature_2m_previous_day3_gfs_seamless: [12],
      weather_code_previous_day3_gfs_seamless: [81],
      cloud_cover_previous_day3_gfs_seamless: [74],
      precipitation_previous_day3_gfs_seamless: [2],
      wind_speed_10m_previous_day3_gfs_seamless: [18],
      wind_direction_10m_previous_day3_gfs_seamless: [315],
      wind_gusts_10m_previous_day3_gfs_seamless: [46],
      precipitation_probability_previous_day3_gfs_seamless: [21],
      weather_code_previous_day3_ecmwf_ifs025: [0],
    };
    expect(parseHourly(hourly, "temperature_2m_previous_day3_gfs_seamless", "weather_code_previous_day3_gfs_seamless")).toMatchObject([
      {
        value: 12,
        weather: {
          condition: "showers",
          cloudPercent: 74,
          precipitationMm: 2,
          windKmh: 18,
          windFromDegrees: 315,
          gustKmh: 46,
          precipitationProbability: 21,
        },
      },
    ]);
  });
});
