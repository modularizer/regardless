/** Read-only weather exploration shared by the browser and Plat tool clients. */
import { dateInZone, metrics, shiftDay, units, utcHour, validDay } from "./model.js";
import type { Series, WeatherDay } from "./model.js";
import { era5, metNorway, openMeteo, singleRun } from "./providers.js";

import { nearbyStationSeries } from "./nearby-station-series.js";
import { nwsSeries, readNws } from "./nws.js";

export interface ExploreInput {
  latitude: number;
  longitude: number;
  timezone: string;
  date: string;
  metric: string;
  run?: string;
}
export async function exploreDay(input: ExploreInput): Promise<WeatherDay> {
  const { latitude, longitude, timezone, date } = input;
  const metric = metrics.find((x) => x === input.metric);
  if (
    !metric ||
    !validDay(date) ||
    typeof timezone !== "string" ||
    timezone.length > 64 ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  ) {
    throw new Error("Enter valid coordinates, a date, and a supported weather metric.");
  }
  let today: string;
  try {
    today = dateInZone(new Date(), timezone);
  } catch {
    throw new Error("Choose a valid place timezone.");
  }
  if (date < "2024-01-01" || date > shiftDay(today, 4)) throw new Error("Choose a date from 2024 through four days ahead.");
  const q = { latitude: Number(latitude.toFixed(4)), longitude: Number(longitude.toFixed(4)), timezone, date, metric };
  const historical = date < today;
  const run = input.run === undefined ? undefined : utcHour(input.run);
  if (
    run === null ||
    (run !== undefined &&
      (!historical ||
        run.slice(0, 10) < "2024-03-14" ||
        run.slice(0, 10) < shiftDay(date, -7) ||
        run.slice(0, 10) > shiftDay(date, 1) ||
        !["00", "06", "12", "18"].includes(run.slice(11, 13))))
  ) {
    throw new Error("Pick a supported UTC initialization within seven days of the historical target date.");
  }
  const jobs = run
    ? [{ label: "Exact model-run archive", get: singleRun(q, run) }]
    : [{ label: "Open-Meteo forecast models", get: openMeteo(q, historical) }];
  const wrap = async (result: Promise<Series | null>) => {
    const series = await result;
    return series ? [series] : [];
  };
  if (!historical) jobs.push({ label: "MET Norway", get: wrap(metNorway(q)) });
  if (!historical && metric !== "precipitation")
    jobs.push({ label: "Weather.gov (U.S. coverage)", get: wrap(readNws(q).then((r) => nwsSeries(r.body, r.retrievedAt, q))) });
  if (historical) {
    if (date <= shiftDay(today, -6)) jobs.push({ label: "ERA5", get: wrap(era5(q)) });
    jobs.push({ label: "Nearby station observations", get: wrap(nearbyStationSeries(q)) });
  }
  const result = await Promise.allSettled(jobs.map((job) => job.get));
  const notices: string[] = [];
  const series = result
    .flatMap((response, i) => {
      if (response.status === "fulfilled") return response.value;
      notices.push((jobs[i]?.label ?? "A source") + " could not be reached or did not return usable data.");
      return [];
    })
    .filter((series) => series.points.some((p) => p.value !== null));
  if (historical && !series.some((s) => s.kind === "reanalysis" || s.kind === "station")) {
    notices.push("No reference is available for this day and location. ERA5 typically arrives several days later.");
  }
  if (run && !series.some((s) => s.kind === "archived-run"))
    notices.push("No model output covers this day and run. Try an earlier initialization or the fixed-lead archive.");
  return { date, timezone, metric, unit: units[metric], series, notices, ...(run ? { runAt: run } : {}) };
}

/** Beyond the fixed seven-day archive, look up genuine global runs. Never extrapolate. */
export async function extendedLead(input: { latitude: number; longitude: number; timezone: string; metric: string; target: string }) {
  const target = utcHour(input.target),
    metric = metrics.find((x) => x === input.metric);
  const { latitude, longitude, timezone } = input;
  if (
    !target ||
    !metric ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    typeof timezone !== "string" ||
    timezone.length > 64
  )
    throw new Error("Invalid forecast target");
  const date = dateInZone(target, timezone);
  if (date < "2024-03-24" || Date.parse(target) > Date.now() + 5 * 86_400_000) return { series: [], unavailable: [] };
  const q = { latitude: Number(latitude.toFixed(4)), longitude: Number(longitude.toFixed(4)), timezone, date, metric };
  const leads = [8, 9, 10];
  const responses = await Promise.allSettled(
    leads.map(async (lead) => {
      const cutoff = Date.parse(target) - lead * 86_400_000;
      const cycle = 6 * 3_600_000;
      const initializedAt = new Date(Math.floor(cutoff / cycle) * cycle).toISOString();
      const rows = await singleRun(q, initializedAt, 12);
      const nonempty = rows.flatMap((row) => {
        const sample = row.points.find((point) => point.time === target && point.value !== null);
        return sample ? [{ ...row, id: row.id + "-global", label: row.label + " (global)", leadDays: lead, points: [sample] }] : [];
      });
      return { lead, series: nonempty };
    }),
  );
  return {
    series: responses.flatMap((response) => (response.status === "fulfilled" ? response.value.series : [])),
    unavailable: responses.flatMap((response, i) =>
      response.status === "rejected" || response.value.series.length === 0 ? [leads[i]] : [],
    ),
  };
}
