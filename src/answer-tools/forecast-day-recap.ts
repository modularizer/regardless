/** Summarize the supplied hourly condition without inventing missing measurements. */
import type { Point, WeatherParameters } from "../weather/model.js";

const severity: Record<string, number> = {
  hail: 6,
  thunder: 6,
  thunderSnow: 6,
  thunderSleet: 6,
  freezingRain: 5,
  freezingDrizzle: 5,
  heavySnow: 4,
  heavyRain: 4,
  snow: 3,
  snowShowers: 3,
  snowGrains: 3,
  sleet: 3,
  rain: 2,
  showers: 2,
  drizzle: 2,
  fog: 1,
  rimeFog: 1,
};

export interface DayRecap {
  meanCloudPercent: number | null;
  condition: NonNullable<WeatherParameters["condition"]> | null;
  cloudPercent: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  precipitationProbability: number | null;
  thunderstormPresent?: boolean | null;
}
export function recapDays(points: Point[], hours: Map<string, string[]>): Map<string, DayRecap> {
  const byHour = new Map(points.map((point) => [point.time, point.weather]));
  return new Map(
    [...hours].map(([date, times]) => {
      const reports = times.map((time) => byHour.get(time));
      const mid = times.length / 2;
      const chosen = reports
        .flatMap((report, index) => (report?.condition ? [{ report, index }] : []))
        .sort(
          (a, b) =>
            (severity[b.report.condition!] ?? 0) - (severity[a.report.condition!] ?? 0) ||
            Math.abs(mid - a.index) - Math.abs(mid - b.index),
        )[0]?.report;
      const known = reports.filter((report): report is WeatherParameters => Boolean(report));
      const max = (key: "windKmh" | "gustKmh" | "precipitationProbability") => {
        const values = known.flatMap((report) => (typeof report[key] === "number" ? [report[key]] : []));
        return values.length ? Math.max(...values) : null;
      };
      const sky = reports.map((report) => report?.cloudPercent);
      const meanCloudPercent =
        sky.length && sky.every((v) => typeof v === "number")
          ? Math.round(sky.reduce<number>((sum, v) => sum + (v ?? 0), 0) / sky.length)
          : null;
      return [
        date,
        {
          meanCloudPercent,
          thunderstormPresent: reports.some(report => /^thunder/i.test(report?.condition ?? "")) ? true :
            reports.length > 0 && reports.every(report => Boolean(report?.condition)) ? false : null,
          condition: chosen?.condition ?? null,
          cloudPercent: chosen?.cloudPercent ?? null,
          windKmh: max("windKmh"),
          gustKmh: max("gustKmh"),
          precipitationProbability: max("precipitationProbability"),
        },
      ];
    }),
  );
}
