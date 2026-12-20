import { describe, expect, it } from "vitest";
import { localAskCard } from "./home-ask-intent.js";
import { latestSnowAnswer, readLastSnow } from "./home-last-snow.js";
import { appPagePath, formatAskCardPath, parseWeatherLocationPath } from "./weather-path.js";
const today = "2026-12-18", recent = "2026-12-17", older = "2026-12-12";
const station = (date, weather) => ({ date, kind: "station", source: "Nearby station", ...weather });
const estimate = (date, snowfallCm) => ({ date, snowfallCm, kind: "estimate", source: "ERA5", high: 1, low: -4 });
describe("Last snowfall", () => {
  it("understands both versions of the observed prompt and restores its readable URL", () => {
    for (const text of ["when did it snow last and how much", "When did it last snow, and how much?", "/last-snow"])
      expect(localAskCard(text, { today })).toEqual({ view: "search", path: "/last-snow" });
    expect(appPagePath.test("/in/bend/or/last-snow")).toBe(true);
    expect(parseWeatherLocationPath("/in/bend/or/last-snow").path).toBe("/last-snow");
    expect(formatAskCardPath({ view: "search", path: "/last-snow" }, "gfs")).toBe("last-snow");
    expect(localAskCard("when did it last snow in Chicago", { today })).toBeNull();
  });
  it("returns a measured amount ahead of an estimate for the same day, in inches", () => {
    expect(latestSnowAnswer([station(recent, { snowfallCm: 2.54 })], [estimate(recent, 10)], older, today))
      .toMatchObject({ date: recent, amount: "1″", kind: "Measured" });
  });
  it("keeps trace, station zero and missing amounts distinct", () => {
    expect(latestSnowAnswer([station(recent, { snowfallCm: 0, trace: true })], [], older, today))
      .toMatchObject({ date: recent, amount: "Trace" });
    expect(latestSnowAnswer([station(recent, { snowfallCm: 0 })], [estimate(recent, 2.54)], older, today)).toBeNull();
    expect(latestSnowAnswer([station(recent, { snowObserved: true, snowfallCm: null })], [], older, today))
      .toMatchObject({ date: recent, amount: "Amount not recorded", kind: "Reported" });
  });
  it("answers from estimates when necessary without reading an old forecast or inventing a total", async () => {
    const calls = [];
    const read = async (endpoint, params) => {
      calls.push({ endpoint, params });
      return { days: params.observationSource === "era5" ? [estimate(recent, 5.08)] : [] };
    };
    expect(await readLastSnow({ today, read, signal: new AbortController().signal }))
      .toMatchObject({ date: recent, kind: "Estimated", amount: "2″", message: expect.stringContaining("No station total") });
    expect(calls).toHaveLength(2);
    expect(calls.every(({ endpoint }) => endpoint === "homePastWeather")).toBe(true);
  });
});
