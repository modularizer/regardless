import { wmoCondition } from "../weather/conditions.js";
import type { Point } from "../weather/model.js";
import { items } from "../weather/model.js";

const hour = 3_600_000;
type StormKind = "snow" | "rain" | "ice" | "thunder" | "precipitation";
export type StormWindow = { kind: StormKind; from: number; to: number; starts: string; ends: string };
type Slot = { kind: StormKind | null; start: string; end: string };

function wetKind(condition: string | undefined, mm: unknown, fallingSnow?: unknown, rain?: unknown): StormKind | null {
  if (/thunder|hail/i.test(condition ?? "")) return "thunder";
  if (typeof fallingSnow === "number" && fallingSnow > 0) return "snow";
  if (!/freezing|sleet/i.test(condition ?? "") && typeof rain === "number" && rain > 0) return "rain";
  if (fallingSnow === 0 && /snow/i.test(condition ?? ""))
    return typeof mm === "number" && mm >= 0.2 ? "precipitation" : null;
  if (typeof mm === "number" && Number.isFinite(mm) && mm < 0.2) return null;
  if (/freezing|sleet/i.test(condition ?? "")) return "ice";
  if (/snow/i.test(condition ?? "")) return "snow";
  if (/rain|showers|drizzle/i.test(condition ?? "")) return "rain";
  return typeof mm === "number" && Number.isFinite(mm) && mm >= 0.2 ? "precipitation" : null;
}

function windowRuns(slots: Slot[], hours: number): StormWindow[] {
  const windows: StormWindow[] = [];
  for (const [i, slot] of slots.entries()) {
    if (!slot.kind) continue;
    const from = i / hours;
    const to = (i + 1) / hours;
    const last = windows.at(-1);
    if (last?.kind === slot.kind && Math.abs(last.to - from) < 1e-5) {
      last.to = to;
      last.ends = slot.end;
    } else windows.push({ kind: slot.kind, from, to, starts: slot.start, ends: slot.end });
  }
  return windows;
}

export function archivedStormTiming(
  weather: Point[], water: Point[], days: Map<string, string[]>, zone: string,
  typed?: { rain: Point[]; showers: Point[]; snowfall: Point[] },
) {
  const conditions = new Map(weather.map((p) => [p.time, p.weather?.condition]));
  const precipitation = new Map(water.map((p) => [p.time, p.value]));
  const rain = new Map(typed?.rain.map((p) => [p.time, p.value]));
  const showers = new Map(typed?.showers.map((p) => [p.time, p.value]));
  const snow = new Map(typed?.snowfall.map((p) => [p.time, p.value]));
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const offsetTime = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return new Map(
    [...days].map(([date, stamps]) => {
      const format = stamps.length === 24 ? time : offsetTime;
      const slots = stamps.map((stamp) => {
        const end = new Date(Date.parse(stamp) + hour).toISOString();
        // Wet codes and accumulations describe the hour ending at their timestamp.
        return {
          kind: wetKind(conditions.get(end), precipitation.get(end), snow.get(end), (rain.get(end) ?? 0) + (showers.get(end) ?? 0)),
          start: format.format(Date.parse(stamp)),
          end: format.format(Date.parse(end)),
        };
      });
      return [date, windowRuns(slots, stamps.length)];
    }),
  );
}

const stamp = (date: string, index: number) => new Date(Date.parse(date + "T00:00:00Z") + index * hour).toISOString().slice(0, 16);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });

export function liveStormTiming(hourly: Record<string, unknown>, date: string) {
  // The live response uses the selected location's wall clock; never parse it as the browser's timezone.
  const indexes = new Map<string, number>();
  for (const [index, time] of items(hourly.time).entries()) if (typeof time === "string") indexes.set(time.slice(0, 16), index);
  const weather = items(hourly.weather_code);
  const water = items(hourly.precipitation);
  const rain = items(hourly.rain);
  const showers = items(hourly.showers);
  const snowfall = items(hourly.snowfall);
  return windowRuns(
    Array.from({ length: 24 }, (_, i) => {
      const end = stamp(date, i + 1);
      const index = indexes.get(end);
      return {
        kind: index === undefined ? null : wetKind(wmoCondition(weather[index]), water[index], snowfall[index], Number(rain[index] ?? 0) + Number(showers[index] ?? 0)),
        start: clock.format(Date.parse(stamp(date, i) + "Z")),
        end: clock.format(Date.parse(end + "Z")),
      };
    }),
    24,
  );
}

export function sharedStormTiming(options: Array<StormWindow[] | undefined>) {
  const present = options.filter((windows): windows is StormWindow[] => Array.isArray(windows));
  if (present.length < 2) return [];
  const all = present.flat();
  const bounds = [...new Set(all.flatMap((w) => [w.from, w.to]))].sort((a, b) => a - b);
  const labels = new Map(
    all.flatMap(
      (w) =>
        [
          [w.from, w.starts],
          [w.to, w.ends],
        ] as const,
    ),
  );
  const result: StormWindow[] = [];
  for (const [i, from] of bounds.slice(0, -1).entries()) {
    const to = bounds[i + 1]!;
    const counts = new Map<StormKind, number>();
    for (const model of present) {
      const vote = model.find((w) => w.from <= from && w.to >= to)?.kind;
      if (vote) counts.set(vote, (counts.get(vote) ?? 0) + 1);
    }
    const leaders = [...counts].filter(([, n]) => n >= 2 && n > present.length / 2);
    if (leaders.length !== 1) continue;
    const kind = leaders[0]![0];
    const last = result.at(-1);
    if (last?.kind === kind && last.to === from) {
      last.to = to;
      last.ends = labels.get(to)!;
    } else result.push({ from, to, kind, starts: labels.get(from)!, ends: labels.get(to)! });
  }
  return result;
}
