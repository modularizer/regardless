import { expect, it } from "vitest";
import { recapDays } from "./forecast-day-recap.js";

const day = "2026-01-13";
const times = Array.from({ length: 24 }, (_, hour) => new Date(Date.UTC(2026, 0, 13, hour)).toISOString());
const calendar = new Map([[day, times]]);
it("shows the wet event, strongest reported wind, and average cloudiness for the day", () => {
  const points = times.map((time, i) => ({
    time,
    value: 8,
    weather: {
      condition: i === 7 ? ("snow" as const) : ("clear" as const),
      windKmh: 14,
      gustKmh: i === 17 ? 68 : 30,
      cloudPercent: i < 12 ? 80 : 20,
      precipitationProbability: i === 7 ? 72 : 14,
    },
  }));
  expect(recapDays(points, calendar).get(day)).toMatchObject({
    condition: "snow",
    windKmh: 14,
    gustKmh: 68,
    precipitationProbability: 72,
    meanCloudPercent: 50,
  });
  expect(recapDays(points.slice(0, 3), calendar).get(day)?.meanCloudPercent).toBeNull();
});
