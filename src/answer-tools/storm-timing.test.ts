import { describe, expect, it } from "vitest";
import { archivedStormTiming, liveStormTiming, sharedStormTiming, type StormWindow } from "./storm-timing.js";

const date = "2026-12-17";
const prefix = date + "T";
const stamp = (hour: number) => prefix + String(hour).padStart(2, "0") + ":00:00.000Z";
const w = (from: number, to: number): StormWindow => ({ kind: "snow", from, to, starts: String(from), ends: String(to) });

describe("daily columns with hourly storm timing", () => {
  it("uses the hour ending at the sample and preserves a dry gap and a change of type", () => {
    const stamps = Array.from({ length: 24 }, (_, i) => stamp(i));
    const weather = [
      { time: stamp(10), value: 0, weather: { condition: "snow" as const } },
      { time: stamp(11), value: 0, weather: { condition: "snow" as const } },
      { time: stamp(13), value: 0, weather: { condition: "rain" as const } },
    ];
    const timing = archivedStormTiming(weather, [], new Map([[date, stamps]]), "UTC").get(date);
    expect(timing).toMatchObject([
      { kind: "snow", from: 9 / 24, to: 11 / 24, starts: "9:00 AM", ends: "11:00 AM" },
      { kind: "rain", from: 12 / 24, to: 13 / 24, starts: "12:00 PM", ends: "1:00 PM" },
    ]);
  });
  it("includes a midnight accumulation at the end of the prior day, and distinguishes generic precipitation", () => {
    const samples = [{ time: "2026-12-18T00:00:00.000Z", value: 0.9 }];
    const timing = archivedStormTiming([], samples, new Map([[date, Array.from({ length: 24 }, (_, i) => stamp(i))]]), "UTC").get(date);
    expect(timing).toMatchObject([{ kind: "precipitation", from: 23 / 24, to: 1, starts: "11:00 PM", ends: "12:00 AM" }]);
  });
  it("uses the live forecast's local wall-clock fields without filling missing hours", () => {
    const timing = liveStormTiming(
      { time: [prefix + "07:00", prefix + "08:00", prefix + "10:00"], weather_code: [73, 73, 63], precipitation: [0.7, 0.8, 1] },
      date,
    );
    expect(timing).toMatchObject([
      { kind: "snow", from: 6 / 24, to: 8 / 24, starts: "6:00 AM", ends: "8:00 AM" },
      { kind: "rain", from: 9 / 24, to: 10 / 24 },
    ]);
  });
  it("shows only a shared time interval for a blend, not a made-up average start", () => {
    expect(sharedStormTiming([[w(0.25, 0.6)], [w(0.4, 0.7)], []])).toEqual([w(0.4, 0.6)]);
    expect(sharedStormTiming([[w(0.25, 0.6)], [{ ...w(0.4, 0.7), kind: "rain" }]])).toEqual([]);
  });
});


it("takes measured forecast type fields over a contradictory generic weather code", () => {
  const date = "2026-12-24";
  const hourly = { time: [date + "T11:00", date + "T12:00"], weather_code: [75, 61],
    rain: [2.8, 0], showers: [0, 0], snowfall: [0, 0.8], precipitation: [2.8, 0.6] };
  expect(liveStormTiming(hourly, date).map(({ kind }) => kind)).toEqual(["rain", "snow"]);
});
