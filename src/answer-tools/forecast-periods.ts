/** Aggregate original hourly forecasts without filling gaps. */
import { items, shiftDay, type Point } from "../weather/model.js";
import { average } from "./home-weather-sources.js";
import { recapDays, type DayRecap } from "./forecast-day-recap.js";
const hour = 3_600_000;
const number = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Positive change in model snowpack depth; not necessarily fresh snowfall. */
export function groundSnowGainMm(start: unknown, end: unknown) {
  const before = number(start),
    after = number(end);
  return before !== null && after !== null && before >= 0 && after >= 0 ? Math.max(0, Math.round((after - before) * 10000) / 10) : null;
}

/** Compare snowpack at two instants, independently of how much snow fell between them. */
export function snowpackWindow(start: unknown, end: unknown) {
  const before = number(start);
  const after = number(end);
  if (before === null || after === null || before < 0 || after < 0) return null;
  return {
    startMm: Math.round(before * 10000) / 10,
    endMm: Math.round(after * 10000) / 10,
    changeMm: Math.round((after - before) * 10000) / 10,
  };
}

export function blendSnowpack(windows: Array<ReturnType<typeof snowpackWindow> | undefined>) {
  // Both endpoints must come from the same contributing models.
  const before = average(windows.map((window) => window?.startMm));
  const after = average(windows.map((window) => window?.endMm));
  return before === null || after === null ? null : snowpackWindow(before / 1000, after / 1000);
}

/** Provider snowfall is for the preceding hour. Do not count the preceding day's midnight. */
export function localDaySnowfallCm(date: string, times: unknown[], snowfall: unknown[], zone?: string) {
  // Local provider labels without UTC offsets cannot uniquely identify repeated civil hours.
  // Use the provider's own daily total on non-24-hour days.
  if (zone) {
    try {
      if (localHourlyStarts(date, zone).length !== 24) return null;
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }
  const expected = Array.from({ length: 23 }, (_, i) => date + "T" + String(i + 1).padStart(2, "0") + ":00");
  expected.push(shiftDay(date, 1) + "T00:00");
  const hours = new Map<string, number | null>();
  const relevant = new Set(expected);
  for (const [index, stamp] of times.entries()) {
    if (typeof stamp !== "string" || !relevant.has(stamp)) continue;
    const value = number(snowfall[index]);
    hours.set(stamp, hours.has(stamp) || value === null || value < 0 ? null : value);
  }
  let total = 0;
  for (const stamp of expected) {
    const value = hours.get(stamp);
    if (value == null) return null;
    total += value;
  }
  return Math.round(total * 1000) / 1000;
}

export function rainAndShowersMm(rain: unknown, showers: unknown) {
  const a = number(rain),
    b = number(showers);
  return a !== null && b !== null && a >= 0 && b >= 0 ? Math.round((a + b) * 1000) / 1000 : null;
}
/** Each slot is [temperature °C, liquid rain mm, falling snow cm, wind km/h]. Null means unreported. */
export type ForecastHour = [
  tempC: number | null, rainMm: number | null, snowCm: number | null, windKmh: number | null,
  fogVisKm?: number | null,
  aqi?: number | null, waterC?: number | null, wavesM?: number | null, observedPrecipMm?: number | null
];
export const denseFogVisibilityKm = 0.402336;
export const fogVisibilityKm = (metres: unknown, code: unknown) =>
  (code === 45 || code === 48) && typeof metres === "number" && Number.isFinite(metres) && metres >= 0
    ? metres / 1000 : null;
export const detectedDenseFog = (hours?: ForecastHourly) =>
  hours?.some((slot) => slot[4] != null && slot[4] <= denseFogVisibilityKm) ?? false;
export type ForecastHourly = ForecastHour[];

export function forecastHourlyReader(source: Record<string, unknown>, field = (name: string) => name) {
  // GMT archive stamps and local-time live stamps are kept on their respective clocks.
  const key = (value: string) => Date.parse(value + (/Z$/.test(value) ? "" : "Z"));
  const index = new Map(items(source.time).flatMap((stamp, i) => typeof stamp === "string" ? [[key(stamp), i] as const] : []));
  const [temperature, rain, showers, snow, wind, visibility, code] = ["temperature_2m", "rain", "showers", "snowfall", "wind_speed_10m", "visibility", "weather_code"]
    .map((name) => items(source[field(name)]));
  const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  return (starts: string[], available = (_instant: number) => true): ForecastHourly | undefined => {
    const values = starts.map((stamp): ForecastHour => {
      const instant = key(stamp);
      if (!available(instant)) return [null, null, null, null];
      const at = index.get(instant) ?? -1;
      // Precipitation carries the end timestamp of the hour; 00:00 reports the prior day’s last hour.
      const end = index.get(instant + hour) ?? -1;
      const result: ForecastHour = [number(temperature?.[at]), rainAndShowersMm(rain?.[end], showers?.[end]),
        nonnegative(snow?.[end]), nonnegative(wind?.[at])];
      const fog = fogVisibilityKm(visibility?.[at], code?.[at]);
      if (fog !== null) result[4] = fog;
      return result;
    });
    return values.some((row) => row.some((value) => value !== null)) ? values : undefined;
  };
}

export function blendForecastHourly(series: (ForecastHourly | undefined)[]): ForecastHourly | undefined {
  const length = Math.max(0, ...series.map((hours) => hours?.length ?? 0));
  if (!length) return undefined;
  const slots = Array.from({ length }, (_, i) => {
    const values = series.map((hours) => hours?.[i]);
    const blend = [0, 1, 2, 3].map((metric) => average(values.map((row) => row?.[metric]))) as ForecastHour;
    const fog = average(values.map((row) => row?.[4]));
    if (fog !== null) blend[4] = fog;
    return blend;
  });
  return slots.some((slot) => slot.some((value) => value != null)) ? slots : undefined;
}

export function localHourlyStarts(date: string, zone: string) {
  const first = Date.parse(shiftDay(date, -1) + "T00:00:00Z");
  const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  return Array.from({ length: 72 }, (_, index) => new Date(first + index * hour))
    .filter((time) => localDate.format(time) === date)
    .map((time) => time.toISOString());
}

/** ASOS p01i is hour-ending liquid-equivalent precipitation, not a snowfall-depth measurement. */
export function observedHourly(date: string, zone: string, now: number, temperatures: Point[], winds: Point[],
  precipitation: Point[], fog: Array<{ time: string; fog: boolean | null; visibilityKm: number | null }>): ForecastHourly | undefined {
  const rounded = (samples: Point[]) => {
    const byHour = new Map<number, { offset: number; value: number }>();
    for (const sample of samples) {
      const at = Date.parse(sample.time);
      const slot = Math.round(at / hour) * hour;
      const offset = Math.abs(slot - at);
      if (at > now || offset > 15 * 60_000 || sample.value === null || !Number.isFinite(sample.value)) continue;
      if ((byHour.get(slot)?.offset ?? Infinity) > offset) byHour.set(slot, { offset, value: sample.value });
    }
    return byHour;
  };
  const t = rounded(temperatures), w = rounded(winds), p = rounded(precipitation);
  const vis = new Map<number, number>();
  for (const obs of fog) {
    const at = Date.parse(obs.time), value = obs.visibilityKm;
    if (at > now || obs.fog !== true || value === null || !Number.isFinite(value) || value < 0) continue;
    const slot = Math.floor(at / hour) * hour;
    vis.set(slot, Math.min(vis.get(slot) ?? Infinity, value));
  }
  const rows = localHourlyStarts(date, zone).map((stamp): ForecastHour => {
    const at = Date.parse(stamp);
    if (at > now) return [null, null, null, null];
    const slot: ForecastHour = [t.get(at)?.value ?? null, null, null, w.get(at)?.value ?? null];
    if (vis.has(at)) slot[4] = vis.get(at)!;
    const amount = p.get(at + hour)?.value;
    if (amount != null && amount >= 0 && at + hour <= now) slot[8] = amount;
    return slot;
  });
  return rows.some((slot) => slot.some((value) => value != null)) ? rows : undefined;
}

export type LocalDay = { date: string; label: string; expectedHours: number };
export type TemperatureDay = {
  date: string;
  high: number | null;
  low?: number | null;
  precipitationMm?: number | null;
  rainMm?: number | null;
  snowfallCm?: number | null;
  snowAccumulationMm?: number | null;
  snowpack?: ReturnType<typeof snowpackWindow>;
  recap?: DayRecap | null;
  availableHours: number;
  expectedHours: number;
};
export type PeriodDetail = {
  starts: string[];
  windows: Record<number, TemperatureDay[]>;
};
export function coverage(points: Point[], days: LocalDay[], hours: Map<string, string[]>, includeLow = false): TemperatureDay[] {
  const indexed = new Map<string, number | null>();
  for (const point of points) {
    const value = point.value;
    const prior = indexed.get(point.time);
    if (value !== null && Number.isFinite(value) && value >= -120 && value <= 80) {
      // Conflicting duplicate hours cannot be used to claim a complete daily high.
      indexed.set(point.time, prior !== undefined && prior !== value ? null : value);
    }
  }
  return days.map(({ date, expectedHours }) => {
    const values = (hours.get(date) ?? []).flatMap((time) => {
      const value = indexed.get(time);
      return typeof value === "number" ? [value] : [];
    });
    return {
      date,
      availableHours: values.length,
      expectedHours,
      ...(includeLow
        ? { low: expectedHours > 0 && values.length === expectedHours ? Math.round(Math.min(...values) * 10) / 10 : null }
        : {}),
      high: expectedHours > 0 && values.length === expectedHours ? Math.round(Math.max(...values) * 10) / 10 : null,
    };
  });
}
export function precipitationDays(points: Point[], hours: Map<string, string[]>) {
  const byHour = new Map(points.map((p) => [p.time, p.value]));
  return new Map(
    [...hours].map(([date, times]) => {
      // The provider reports the preceding hour. A midnight sample belongs to the day ending at midnight.
      const values = times.map((t) => byHour.get(new Date(Date.parse(t) + hour).toISOString()));
      return [
        date,
        times.length && values.every((v) => typeof v === "number" && v >= 0 && Number.isFinite(v))
          ? Math.round(values.reduce<number>((sum, v) => sum + (v ?? 0), 0) * 10) / 10
          : null,
      ];
    }),
  );
}
/** Split the selected local date into actual provider hours, including on DST transitions. */
export function forecastPeriods(
  times: string[],
  points: Point[],
  rain: Point[],
  extras?: { rain: Point[]; showers: Point[]; snowfall: Point[]; depth?: Point[] },
): PeriodDetail {
  const windows: PeriodDetail["windows"] = {};
  const depths = new Map(extras?.depth?.map((point) => [point.time, point.value]));
  for (const size of [12, 6, 3, 1]) {
    const buckets = new Map<string, string[]>();
    for (let i = 0; i < times.length; i += size) {
      buckets.set(times[i]!, times.slice(i, i + size));
    }
    const summaries = [...buckets].map(([date, hours]) => ({ date, label: date, expectedHours: hours.length }));
    const water = precipitationDays(rain, buckets);
    const recap = recapDays(points, buckets);
    const stratiform = extras && precipitationDays(extras.rain, buckets);
    const showers = extras && precipitationDays(extras.showers, buckets);
    const snowfall = extras && precipitationDays(extras.snowfall, buckets);
    windows[size] = coverage(points, summaries, buckets, size > 1).map((period) => {
      const snowpack = extras ? snowpackWindow(
        depths.get(period.date),
        depths.get(new Date(Date.parse(period.date) + period.expectedHours * hour).toISOString()),
      ) : null;
      return {
        ...period,
        precipitationMm: water.get(period.date) ?? null,
        ...(extras ? {
          rainMm: rainAndShowersMm(stratiform?.get(period.date), showers?.get(period.date)),
          snowfallCm: snowfall?.get(period.date) ?? null,
          snowAccumulationMm: snowpack ? Math.max(0, snowpack.changeMm) : null,
          snowpack,
        } : {}),
        recap: recap.get(period.date) ?? null,
      };
    });
  }
  return { starts: times, windows };
}
