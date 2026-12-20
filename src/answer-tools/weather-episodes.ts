/** Forecast shape from supported hourly measurements, not inferred storm tracks or warnings. */
import { solarAltitude } from "../astronomy/day.js";
import type { Point } from "../weather/model.js";

const hourMs = 3_600_000;
export const episodeThresholds = { wet: 0.5, heat: (85 - 32) / 1.8, cold: 0, wind: 72, cloud: 60 } as const;
export type EpisodeKind = "wet" | "heat" | "cold" | "wind" | "thunder" | "cloud" | "sun" | "rain" | "snow";
interface Sample {
  time: string;
  day: number;
  portion: number;
  next: number;
}
export interface WeatherEpisode {
  kind: EpisodeKind;
  start: number;
  end: number;
  startedAt: string;
  peakAt: string;
  peak: number;
  peakOffset: number;
  hours: number;
  activeHours: number;
  clipped: boolean;
  form: "burst" | "rapid rise" | "steady" | "sustained" | "repeated";
}

/** Translate valid hourly samples into exhibit geometry respecting 23/25-hour days. */
export function hourlyEpisodeShapes(
  hours: Map<string, string[]>,
  temperature: Point[],
  rain: Point[],
  gust: Point[],
  place?: { latitude: number; longitude: number },
): WeatherEpisode[] {
  const axis: Sample[] = [];
  for (const [day, times] of [...hours.values()].entries()) {
    for (const [i, time] of times.entries()) axis.push({ time, day, portion: i / times.length, next: (i + 1) / times.length });
  }
  const temperatures = new Map(temperature.map((p) => [p.time, p]));
  const rains = new Map(rain.map((p) => [p.time, p.value]));
  const gusts = new Map(gust.map((p) => [p.time, p.value]));
  function values(kind: EpisodeKind, sample: Sample) {
    const t = temperatures.get(sample.time),
      v = t?.value;
    if (kind === "wet") return rains.get(new Date(Date.parse(sample.time) + hourMs).toISOString()) ?? null;
    if (kind === "rain" || kind === "snow") {
      if (!t?.weather?.condition) return null;
      const c = t.weather.condition;
      const matches = kind === "rain" ? /rain|drizzle|showers/i.test(c) && !/snow/i.test(c) : /snow|sleet/i.test(c);
      return matches ? (/^heavy/i.test(c) ? 2 : 1) : 0;
    }
    if (kind === "sun") {
      if (!place || !t?.weather?.condition) return null;
      const sun = solarAltitude(Date.parse(sample.time) + hourMs / 2, place.latitude, place.longitude);
      return sun > 0 && ["clear", "mostlyClear"].includes(t.weather.condition) ? sun : 0;
    }
    if (kind === "cloud") return t?.weather?.cloudPercent ?? null;
    if (kind === "wind") return gusts.get(sample.time) ?? null;
    if (kind === "thunder") return t?.weather?.condition ? (/^thunder|^hail$/.test(t.weather.condition) ? 1 : 0) : null;
    return v ?? null;
  }
  function meets(kind: EpisodeKind, value: number | null) {
    if (value === null || !Number.isFinite(value)) return false;
    switch (kind) {
      case "heat":
        return value >= episodeThresholds.heat;
      case "cold":
        return value <= episodeThresholds.cold;
      case "wet":
        return value >= episodeThresholds.wet;
      case "rain":
      case "snow":
      case "sun":
        return value > 0;
      case "cloud":
        return value >= episodeThresholds.cloud;
      case "wind":
        return value >= episodeThresholds.wind;
      case "thunder":
        return value === 1;
    }
  }
  const all: WeatherEpisode[] = [];
  for (const kind of ["wet", "heat", "cold", "wind", "thunder", "cloud", "sun", "rain", "snow"] as const) {
    let active: { first: number; last: number; peakAt: number; peak: number } | null = null;
    const group: WeatherEpisode[] = [];
    const intensity = (v: number) => (kind === "cold" ? -v : v);
    function flush() {
      if (!active) return;
      const { first, last, peakAt, peak } = active;
      const start = axis[first]!,
        end = axis[last]!,
        hours = last - first + 1;
      const firstValue = values(kind, start)!;
      const gain = intensity(peak) - intensity(firstValue);
      const fast =
        peakAt - first <= 3 &&
        (["wet", "rain", "snow"].includes(kind) ? gain >= 3 : kind === "wind" ? gain >= 18 : kind === "thunder" ? false : gain >= 5);
      const clipped =
        !axis[first - 1] || values(kind, axis[first - 1]!) === null || !axis[last + 1] || values(kind, axis[last + 1]!) === null;
      group.push({
        kind,
        start: start.day + start.portion,
        end: end.day + end.next,
        startedAt: start.time,
        peakAt: axis[peakAt]!.time,
        peak,
        peakOffset: axis[peakAt]!.day + axis[peakAt]!.portion,
        hours,
        activeHours: hours,
        clipped,
        form: hours >= 24 ? "sustained" : fast ? "rapid rise" : hours <= 4 ? "burst" : "steady",
      });
      active = null;
    }
    for (const [i, sample] of axis.entries()) {
      const v = values(kind, sample);
      if (v === null || !meets(kind, v)) {
        flush();
        continue;
      }
      if (active && Date.parse(sample.time) - Date.parse(axis[active.last]!.time) !== hourMs) flush();
      if (!active) {
        active = { first: i, last: i, peakAt: i, peak: v };
        continue;
      }
      active.last = i;
      if (intensity(v) > intensity(active.peak)) {
        active.peak = v;
        active.peakAt = i;
      }
    }
    flush();
    // Consecutive hot afternoons are one multi-day signal even when nights cool.
    if (kind === "heat") {
      const merged: WeatherEpisode[] = [];
      for (const next of group) {
        const prev = merged.at(-1);
        if (
          prev &&
          next.start - prev.end <= 1.02 &&
          Math.floor(next.start) <= Math.floor(prev.end) + 1 &&
          axis
            .filter((sample) => sample.day + sample.portion >= prev.end && sample.day + sample.portion < next.start)
            .every((sample) => values(kind, sample) !== null)
        ) {
          prev.end = next.end;
          prev.hours = Math.round((+new Date(next.startedAt) - +new Date(prev.startedAt)) / hourMs) + next.hours;
          prev.activeHours += next.activeHours;
          prev.clipped ||= next.clipped;
          if (next.peak > prev.peak) {
            prev.peak = next.peak;
            prev.peakAt = next.peakAt;
            prev.peakOffset = next.peakOffset;
          }
          prev.form = "repeated";
        } else merged.push(next);
      }
      group.splice(0, group.length, ...merged);
    }
    all.push(...group.sort((a, b) => intensity(b.peak) - intensity(a.peak) || b.hours - a.hours).slice(0, 8));
  }
  return all.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));
}
