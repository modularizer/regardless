/** Compare a live forecast week with immutable earlier captures for the same local dates. */
import { dateInZone, models, record, shiftDay } from "../weather/model.js";
import { parseHourly } from "../weather/providers.js";
import { nwsSource, parseNws, readNws } from "../weather/nws.js";
import { recapDays } from "./forecast-day-recap.js";
import { coverage, forecastPeriods, precipitationDays, type LocalDay, type PeriodDetail, type TemperatureDay } from "./forecast-periods.js";
import { hourlyEpisodeShapes, type WeatherEpisode } from "./weather-episodes.js";
import { getSource, sourceURL } from "../weather/upstream.js";

const hour = 3_600_000;
const modelFamily = "open-meteo";
const metrics = {
  temperature: { key: "temperature_2m", label: "Air temperature", highLabel: "Daily high" },
  apparentTemperature: { key: "apparent_temperature", label: "Feels-like temperature", highLabel: "Feels-like daily high" },
} as const;
export type WeeklyMetric = keyof typeof metrics;
type Metric = WeeklyMetric;
type Family = typeof modelFamily | typeof nwsSource;
import { parseWeeklyLocation, WeeklyForecastEvolutionError, type Location } from "../weather/location-query.js";
export { parseWeeklyLocation, WeeklyForecastEvolutionError } from "../weather/location-query.js";
export type { Location } from "../weather/location-query.js";
type Provider = { id: string; label: string; provider: string };
export type WeeklyPayload = { family: Family; body: string; retrievedAt: string; captureId: string | null; liveReceiptId?: string; stale?: boolean };
export type DetailRequest = { date: string; source: string };
type Vintage = {
  mode: "live" | "saved";
  captureId: string | null;
  retrievedAt: string;
  issuedAt: string | null;
  days: TemperatureDay[];
  episodes?: WeatherEpisode[];
  detail?: PeriodDetail;
};
type Timeline = {
  type: "condition-timeline";
  heading: string;
  unit: string;
  periods: { label: string; condition: "neutral"; temperature: number | null }[];
};
type Comparison = {
  type: "forecast-comparison";
  heading: string;
  target: string;
  unit: string;
  forecasts: { label: string; value: number | null }[];
  observed: null;
};
export type WeeklySource = Provider & {
  current: Vintage | null;
  history: Vintage[];
  comparisonByDay: Record<string, Comparison>;
  timeline: Timeline | null;
};
export interface WeeklyReaders {
  liveModel(location: Location, today: string, metric: Metric, count?: number): Promise<WeeklyPayload>;
  liveNws(location: Location): Promise<WeeklyPayload | null>;
  saved?(location: Location, first: Date, last: Date, asOf: Date, metric: Metric, count: number): Promise<{ snapshots: WeeklyPayload[]; unreadable: number }>;
}

/** Classify UTC sample hours into exact local dates, including short/long DST days. */
function calendar(now: Date, timezone: string, count: number) {
  const today = dateInZone(now, timezone);
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const label = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  const dates = Array.from({ length: count }, (_, i) => shiftDay(today, i));
  const hours = new Map(dates.map((date) => [date, [] as string[]]));
  const start = Date.parse(shiftDay(today, -1) + "T00:00:00Z");
  for (let h = 0; h < (count + 2) * 24; h++) {
    const when = new Date(start + h * hour);
    hours.get(format.format(when))?.push(when.toISOString());
  }
  const days: LocalDay[] = dates.map((date) => ({
    date,
    label: label.format(new Date(date + "T12:00:00Z")),
    expectedHours: hours.get(date)?.length ?? 0,
  }));
  const expected = Array.from(hours.values()).flat();
  if (!expected.length) throw new WeeklyForecastEvolutionError("No hourly sample times for that week.");
  return { today, days, hours, first: new Date(expected[0]!), last: new Date(expected.at(-1)!) };
}
const providers: Provider[] = [
  ...models.map(([id, label]) => ({ id, label, provider: "Open-Meteo" })),
  { id: nwsSource, label: "Weather.gov", provider: "National Weather Service · Weather.gov hourly forecast" },
];
function versionsFor(
  sample: WeeklyPayload,
  days: LocalDay[],
  hours: Map<string, string[]>,
  metric: Metric,
  withPrecip: boolean,
  place: Location,
  detail?: DetailRequest,
) {
  if (!Number.isFinite(Date.parse(sample.retrievedAt))) throw new Error("Invalid forecast retrieval time");
  const base = {
    mode: sample.captureId === null ? ("live" as const) : ("saved" as const),
    captureId: sample.captureId,
    retrievedAt: sample.retrievedAt,
  };
  if (sample.family === nwsSource) {
    if (metric !== "temperature") return [];
    const { points, issuedAt } = parseNws(sample.body, metrics.temperature.key);
    const periodDetail = detail?.source === nwsSource ? forecastPeriods(hours.get(detail.date) ?? [], points, []) : undefined;
    const recap = withPrecip ? recapDays(points, hours) : null;
    return [
      {
        id: nwsSource,
        vintage: {
          ...base,
          issuedAt,
          days: coverage(points, days, hours, withPrecip).map((day) => ({
            ...day,
            ...(recap ? { recap: recap.get(day.date) ?? null } : {}),
          })),
          ...(withPrecip ? { episodes: hourlyEpisodeShapes(hours, points, [], [], place) } : {}),
          ...(periodDetail ? { detail: periodDetail } : {}),
        },
      },
    ];
  }
  const data = record(record(JSON.parse(sample.body)).hourly);
  return models.flatMap(([id]) => {
    const points = parseHourly(data, metrics[metric].key + "_" + id, "weather_code_" + id);
    if (!points.length) return [];
    const rain = withPrecip ? parseHourly(data, "precipitation_" + id) : [];
    const precipitation = withPrecip ? precipitationDays(rain, hours) : null;
    const periodDetail = detail?.source === id ? forecastPeriods(hours.get(detail.date) ?? [], points, rain) : undefined;
    const recaps = withPrecip ? recapDays(points, hours) : null;
    const daily = coverage(points, days, hours, withPrecip).map((day) =>
      precipitation ? { ...day, precipitationMm: precipitation.get(day.date) ?? null, recap: recaps?.get(day.date) ?? null } : day,
    );
    return [
      {
        id,
        vintage: {
          ...base,
          issuedAt: null,
          days: daily,
          ...(withPrecip ? { episodes: hourlyEpisodeShapes(hours, points, rain, parseHourly(data, "wind_gusts_10m_" + id), place) } : {}),
          ...(periodDetail ? { detail: periodDetail } : {}),
        },
      },
    ];
  });
}

export function weeklyModelUrl(location: Location, today: string, metric: Metric, count = 7) {
  // Query the same model identifiers as the recorder in UTC, with time-zone boundary padding.
  return sourceURL("https://api.open-meteo.com/v1/forecast", {
      latitude: location.latitude,
      longitude: location.longitude,
      timezone: "GMT",
      start_date: shiftDay(today, -1),
      end_date: shiftDay(today, count),
      hourly:
        metrics[metric].key +
        (count === 10 ? ",precipitation,wind_speed_10m,wind_gusts_10m,weather_code,cloud_cover,precipitation_probability" : ""),
      models: models.map(([id]) => id).join(","),
  });
}
export async function readLiveModel(location: Location, today: string, metric: Metric, count = 7): Promise<WeeklyPayload> {
  const response = await getSource(weeklyModelUrl(location, today, metric, count), 15 * 60_000);
  return { family: modelFamily, body: response.body, retrievedAt: response.retrievedAt, captureId: null,
    ...(response.receiptId ? { liveReceiptId: response.receiptId } : {}), ...(response.stale ? { stale: true } : {}),
  };
}
export async function readLiveNws(location: Location): Promise<WeeklyPayload> {
  const response = await readNws(location);
  return { family: nwsSource, body: response.body, retrievedAt: response.retrievedAt, captureId: null };
}
export async function weeklyForecastEvolutionWith(
  input: unknown,
  now: Date,
  readers: WeeklyReaders,
  count: 7 | 10 = 7,
  detail?: DetailRequest,
) {
  const location = parseWeeklyLocation(input, now);
  const { metric: requested } = record(input);
  const metric = requested === undefined ? "temperature" : requested;
  if (metric !== "temperature" && metric !== "apparentTemperature")
    throw new WeeklyForecastEvolutionError("Choose air temperature or feels-like temperature.");
  const { label: metricLabel, highLabel: dailyHighLabel } = metrics[metric];
  const { today, days, hours, first, last } = calendar(now, location.timezone, count);
  if (detail && (!hours.has(detail.date) || !providers.some((p) => p.id === detail.source))) {
    throw new WeeklyForecastEvolutionError("Choose a forecast day and source in the chart.");
  }
  const [modelsLive, nwsLive, archive] = await Promise.allSettled([
    readers.liveModel(location, today, metric, count),
    metric === "temperature" ? readers.liveNws(location) : Promise.resolve(null),
    readers.saved?.(location, first, last, now, metric, count) ?? Promise.resolve({ snapshots: [], unreadable: 0 }),
  ]);
  const current = new Map<string, Vintage>();
  const history = new Map<string, Vintage[]>();
  const notices: string[] = [];
  for (const [reply, label] of [
    [modelsLive, "Open-Meteo"],
    [nwsLive, "Weather.gov"],
  ] as const) {
    if (reply.status === "fulfilled") {
      if (reply.value === null) continue;
      if (reply.value.stale) {
        notices.push(label + " could not be refreshed. Any saved forecasts are shown as earlier captures, not as a live feed.");
        continue;
      }
      try {
        const slices = versionsFor(reply.value, days, hours, metric, count === 10, location, detail);
        if (slices.some(({ vintage }) => vintage.days.some((day) => day.availableHours > 0))) {
          for (const { id, vintage } of slices) current.set(id, vintage);
          continue;
        }
      } catch {
        /* Invalid live data is unavailable, never substituted with a saved reading. */
      }
    }
    notices.push(label + " did not provide a usable live forecast for this place and week.");
  }
  if (archive.status === "fulfilled") {
    let unreadable = archive.value.unreadable;
    for (const sample of archive.value.snapshots) {
      // A later or malformed capture cannot serve as evidence available at this request time.
      if (!sample.captureId || Date.parse(sample.retrievedAt) > +now ||
        (modelsLive.status === "fulfilled" && !modelsLive.value.stale && sample.captureId === modelsLive.value.liveReceiptId)) continue;
      try {
        for (const { id, vintage } of versionsFor(sample, days, hours, metric, count === 10, location, detail)) {
          if (vintage.issuedAt && Date.parse(vintage.issuedAt) > Date.parse(vintage.retrievedAt)) continue;
          if (!vintage.days.some((day) => day.availableHours > 0)) continue;
          const prior = history.get(id) ?? [];
          prior.push(vintage);
          history.set(id, prior);
        }
      } catch {
        unreadable++;
      }
    }
    if (unreadable) notices.push("Some saved versions could not be decoded.");
  } else notices.push("The local forecast archive couldn’t be read.");
  if (!readers.saved) notices.push("The local archive is off. Earlier forecasts are not reconstructed.");
  else if (!history.size) notices.push("No earlier captures cover this week at these exact coordinates.");
  if (metric === "apparentTemperature")
    notices.push("Only provider-reported feels-like forecasts are included. Older captures may not contain this metric.");
  notices.push(
    "A daily high is the maximum predicted hourly " +
      (metric === "temperature" ? "air temperature" : "feels-like temperature") +
      "; it is omitted if the local day is incomplete.",
  );

  const formatInstant = new Intl.DateTimeFormat("en-US", {
    timeZone: location.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
  const sources: WeeklySource[] = providers.flatMap((provider) => {
    const live = current.get(provider.id) ?? null,
      saved = (history.get(provider.id) ?? []).sort((a, b) => a.retrievedAt.localeCompare(b.retrievedAt));
    if (!live && !saved.length) return [];
    const names = new Map<string, number>();
    const savedLabels = saved.map((v) => {
      const label = "Saved " + formatInstant.format(new Date(v.retrievedAt));
      const seen = (names.get(label) ?? 0) + 1;
      names.set(label, seen);
      return seen === 1 ? label : label + " · " + seen;
    });
    const comparisonByDay = Object.fromEntries(
      days.map(({ date, label }, i) => {
        const forecasts = saved.map((v, j) => ({ label: savedLabels[j]!, value: v.days[i]?.high ?? null }));
        if (live) forecasts.push({ label: "Latest feed", value: live.days[i]?.high ?? null });
        return [
          date,
          {
            type: "forecast-comparison" as const,
            heading: provider.label + " · " + (metric === "temperature" ? "forecast revisions" : "feels-like revisions"),
            target: label,
            unit: "°C",
            forecasts,
            observed: null,
          },
        ];
      }),
    );
    return [
      {
        ...provider,
        current: live,
        history: saved,
        comparisonByDay,
        timeline: live
          ? {
              type: "condition-timeline",
              heading: provider.label + " · " + (metric === "temperature" ? "daily highs" : "feels-like daily highs"),
              unit: "°C",
              periods: days.map(({ label }, i) => ({ label, condition: "neutral", temperature: live.days[i]?.high ?? null })),
            }
          : null,
      },
    ];
  });
  return { asOf: now.toISOString(), timezone: location.timezone, metric, metricLabel, dailyHighLabel, unit: "°C", days, sources, notices };
}
