import { describe, expect, it } from "vitest";
import { exactSnowStreak } from "./home-ask-intent.js";
import { describeAskAction } from "./home-ask-views.js";
import { parseWeatherSearch } from "./weather-search.js";
import { appPagePath, formatAskCardPath, weatherSearchPagePath } from "./weather-path.js";

const today = "2026-12-20";
const question = "When was the last time we got three snow days in a row";
describe("Exact historical snowfall streaks", () => {
  it("uses one positive snowfall measurement per completed calendar day", () => {
    const card = exactSnowStreak(question + "?", today);
    const path = "/" + formatAskCardPath(card);
    expect(appPagePath.test(path)).toBe(true);
    expect(weatherSearchPagePath.test(path)).toBe(true);
    const search = parseWeatherSearch(path, today);
    expect(search).toMatchObject({
      until: "2026-12-17",
      availableThrough: "2026-12-19",
      scope: "past",
      rolling: true,
      measurementsOnly: true,
      estimate: false,
      filters: [{ name: "snow", op: "gt", amount: 0, unit: "in" }],
      steps: [{ offset: 1 }, { offset: 2 }],
    });
    expect(describeAskAction(card, today).summary).toContain("Station measurements · Newest first");
    expect(describeAskAction(card, today).summary).not.toContain("storm reports");
    expect(card).not.toHaveProperty("location");
    expect(exactSnowStreak(question + " near me?", today)).toEqual(card);
  });

  it("keeps a named location and does not silently drop additional constraints", () => {
    expect(exactSnowStreak(question + " in Bend, Oregon?", today)).toMatchObject({ location: "Bend, Oregon" });
    expect(exactSnowStreak(question + " in Bend, Oregon, measurements only?", today)).toMatchObject({ location: "Bend, Oregon" });
    expect(exactSnowStreak("When did it last get 4 consecutive snowfall days here?", today)?.path.match(/\/followed-by\//g)).toHaveLength(3);
    for (const suffix of [" in January 2024", " in Bend this winter", " since 1990", " using estimates", " with an inch of snow"]) {
      expect(exactSnowStreak(question + suffix + "?", today)).toBeNull();
    }
  });
});
