/** Fixed lead days on the vertical axis; completed dates independent of forecast availability. */
import {
  agreement,
  average,
  blendDates,
  forecastSource,
  modelFields,
  observationSource,
  readForecastSources,
  type ForecastSource,
  type Model,
  type ObservationSource,
} from "./home-weather-sources.js";
import { parseHourly } from "../weather/providers.js";
import { homeStationObservations } from "./home-station-observations.js";
import { dateInZone, record, shiftDay, validDay } from "../weather/model.js";
import { readOpenMeteoRange } from "../weather/open-meteo-range.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import { blendForecastHourly, blendSnowpack, coverage, detectedDenseFog, forecastHourlyReader, forecastPeriods, localHourlyStarts, observedHourly, precipitationDays, rainAndShowersMm, type snowpackWindow, type ForecastHourly } from "./forecast-periods.js";
import { recapDays, type DayRecap } from "./forecast-day-recap.js";
import { archivedStormTiming, sharedStormTiming, type StormWindow } from "./storm-timing.js";
import { getProviderCapturesByDate, providerDatabase } from "../weather/provider-archive.js";
import { homeNwsLabel, homeNwsSource, readNwsHomeHistory } from "./home-weather-gov.js";
import { homePastWeather, liveHomeForecastUrl, parseHomeForecastDays } from "./home-weather.js";
import { parseForecastLocation, WeeklyForecastEvolutionError, type ForecastLocation } from "../weather/location-query.js";

const hour = 3_600_000;
const leads = [1, 2, 3, 4, 5, 6, 7];
const defaultArchive: Model = "gfs_seamless";
const fields = ["temperature_2m", "weather_code", "precipitation", "cloud_cover", "wind_speed_10m", "wind_gusts_10m"];
const forecastFields = [...fields, "rain", "showers", "snowfall"];

function precipitationParts(source: Record<string, unknown>, name = (field: string) => field) {
  return {
    rain: parseHourly(source, name("rain")),
    showers: parseHourly(source, name("showers")),
    snowfall: parseHourly(source, name("snowfall")),
  };
}

function runField(source: Record<string, unknown>, field: string, lead: number, model: Model) {
  const key = field + "_previous_day" + lead;
  return Object.hasOwn(source, key) ? key : key + "_" + model;
}

export const localPeriodStarts = localHourlyStarts;

export function hourlyLeadRows(payload: unknown, starts: string[], size: number, asOf: Date, model = defaultArchive) {
  const source = record(record(payload).hourly);
  return leads.map((lead) => {
    const name = (field: string) => runField(source, field, lead, model);
    const points = parseHourly(source, name("temperature_2m"), name("weather_code"));
    const rain = parseHourly(source, name("precipitation"));
    const days = (forecastPeriods(starts, points, rain, precipitationParts(source, name)).windows[size] ?? []).filter(
      (period) => Date.parse(period.date) + (period.expectedHours - lead * 24) * hour <= +asOf,
    );
    const hourly = forecastHourlyReader(source, name)(starts, (instant) => instant + hour - lead * 24 * hour <= +asOf);
    return { lead, days, hourly };
  });
}

function blendHistory<
  T extends {
    date: string;
    high: number | null;
    low?: number | null;
    precipitationMm?: number | null;
    rainMm?: number | null;
    snowfallCm?: number | null;
    snowAccumulationMm?: number | null;
    snowpack?: ReturnType<typeof snowpackWindow>;
    recap?: DayRecap | null;
    stormTiming?: StormWindow[];
    hourly?: ForecastHourly | undefined;
  },
>(series: { lead: number; days: T[]; hourly?: ForecastHourly | undefined }[][]) {
  return leads.map((lead) => ({
    lead,
    hourly: blendForecastHourly(series.map((rows) => rows.find((row) => row.lead === lead)?.hourly)),
    days: blendPeriods(series.map((rows) => rows.find((row) => row.lead === lead)?.days ?? [])),
  }));
}

function blendPeriods(
  series: {
    date: string;
    high: number | null;
    low?: number | null;
    precipitationMm?: number | null;
    rainMm?: number | null;
    snowfallCm?: number | null;
    snowAccumulationMm?: number | null;
    snowpack?: ReturnType<typeof snowpackWindow>;
    recap?: Partial<DayRecap> | null;
    stormTiming?: StormWindow[];
    hourly?: ForecastHourly | undefined;
  }[][],
) {
  return blendDates(series).map(({ readings, ...value }) => {
    const snowpack = blendSnowpack(readings.map((reading) => reading.snowpack));
    return {
      ...value,
      stormTiming: sharedStormTiming(readings.map((reading) => reading.stormTiming)),
      hourly: blendForecastHourly(readings.map((reading) => reading.hourly)),
      rainMm: average(readings.map((reading) => reading.rainMm)),
      snowfallCm: average(readings.map((reading) => reading.snowfallCm)),
      snowAccumulationMm: snowpack ? Math.max(0, snowpack.changeMm) : average(readings.map((reading) => reading.snowAccumulationMm)),
      snowpack,
      recap: {
        condition: agreement(readings.map((reading) => reading.recap?.condition)),
        meanCloudPercent: average(readings.map((reading) => reading.recap?.meanCloudPercent)),
        gustKmh: average(readings.map((reading) => reading.recap?.gustKmh)),
        windKmh: average(readings.map((reading) => reading.recap?.windKmh)),
      },
    };
  });
}

async function homePeriodHistory(
  place: ForecastLocation,
  date: string,
  size: number,
  now: Date,
  choice: ForecastSource,
  observations: ObservationSource,
  observationsOnly = false,
) {
  const starts = localPeriodStarts(date, place.timezone);
  const anchors = starts.filter((_, i) => i % size === 0);
  const bounds = {
    latitude: place.latitude,
    longitude: place.longitude,
    timezone: "GMT",
    start_date: shiftDay(date, -1),
    end_date: shiftDay(date, 1),
  };
  const forecast = async (model: Model | "auto") => {
    const reply = await readOpenMeteoRange(
      sourceURL("https://previous-runs-api.open-meteo.com/v1/forecast", {
        ...bounds,
        ...(place.elevation === undefined ? {} : { elevation: place.elevation }),
        models: model === "auto" ? defaultArchive : model,
        hourly: leads.flatMap((lead) => forecastFields.map((field) => field + "_previous_day" + lead)).join(","),
      }),
      60 * 60_000,
    );
    return hourlyLeadRows(reply, starts, size, now, model === "auto" ? defaultArchive : model);
  };
  const latest = async (model: Model | "auto") => {
    if (Date.parse(starts.at(-1) ?? "") + hour < +now) return { days: [], hourly: undefined };
    const reply = await getSource(
      sourceURL("https://api.open-meteo.com/v1/forecast", {
        ...bounds,
        ...(place.elevation === undefined ? {} : { elevation: place.elevation }),
        ...(model === "auto" ? {} : { models: model }),
        hourly: [...forecastFields, "snow_depth"].join(","),
      }),
      15 * 60_000,
    );
    const payload = record(JSON.parse(reply.body));
    const raw = modelFields(payload.hourly, model);
    const units = modelFields(payload.hourly_units, model);
    const days = (
      forecastPeriods(starts, parseHourly(raw, "temperature_2m", "weather_code"), parseHourly(raw, "precipitation"), {
        ...precipitationParts(raw),
        ...(units.snow_depth === "m" ? { depth: parseHourly(raw, "snow_depth") } : {}),
      }).windows[size] ?? []
    ).filter((period) => Date.parse(period.date) + period.expectedHours * hour > +now);
    return { days, hourly: forecastHourlyReader(raw)(starts) };
  };
  const actual = async () => {
    if (!starts.some((time) => Date.parse(time) + hour <= +now)) return { days: [], hourly: undefined };
    const [station, estimate] = await Promise.allSettled([
      observations === "era5" ? Promise.resolve(null) : homeStationObservations(place, date, date, now),
      observations === "station"
        ? Promise.resolve(null)
        : readOpenMeteoRange(
            sourceURL("https://archive-api.open-meteo.com/v1/archive", { ...bounds, models: "era5", hourly: fields.join(",") }),
            60 * 60_000,
          ),
    ]);
    const raw = estimate.status === "fulfilled" && estimate.value ? record(estimate.value.hourly) : {};
    const local = station.status === "fulfilled" ? station.value : null;
    const observed = observedHourly(date, place.timezone, +now,
      local?.temperatures ?? [], local?.winds ?? [], local?.precipitation ?? [], local?.visibility ?? []);
    const estimates =
      forecastPeriods(starts, parseHourly(raw, "temperature_2m", "weather_code"), parseHourly(raw, "precipitation")).windows[size] ?? [];
    const days = estimates.flatMap((period) => {
      if (Date.parse(period.date) + period.expectedHours * hour > +now) return [];
      const index = starts.indexOf(period.date);
      const readings = starts
        .slice(index, index + period.expectedHours)
        .flatMap((_, offset) => { const value = observed?.[index + offset]?.[0]; return value == null ? [] : [value]; });
      if (local && readings.length === period.expectedHours)
        return [
          {
            ...period,
            high: Math.max(...readings),
            low: size > 1 ? Math.min(...readings) : null,
            precipitationMm: null,
            recap: null,
            kind: "station",
            source: local.source,
          },
        ];
      return period.availableHours > 0 ? [{ ...period, kind: "estimate", source: "ERA5 via Open-Meteo" }] : [];
    });
    return { days, hourly: observed };
  };
  const beyondArchive = date > shiftDay(dateInZone(now, place.timezone), 7);
  const [old, readings, current] = await Promise.allSettled([
    observationsOnly || beyondArchive ? Promise.resolve(null) : readForecastSources(choice === "auto" ? defaultArchive : choice, forecast),
    actual(),
    observationsOnly ? Promise.resolve(null) : readForecastSources(choice, latest),
  ]);
  return {
    today: dateInZone(now, place.timezone),
    forecastSource: choice,
    date,
    size,
    anchors,
    ends: anchors.map((_, i) => new Date(Date.parse(starts[Math.min(starts.length, (i + 1) * size) - 1]!) + hour).toISOString()),
    asOf: now.toISOString(),
    source: old.status === "fulfilled" ? (old.value?.source ?? null) : null,
    actuals: readings.status === "fulfilled" ? readings.value.days : [],
    actualHours: readings.status === "fulfilled" ? readings.value.hourly : undefined,
    forecasts: old.status === "fulfilled" && old.value ? (choice === "blend" ? blendHistory(old.value.data) : old.value.data[0]) : [],
    latestHours: current.status === "fulfilled" && current.value
      ? (choice === "blend" ? blendForecastHourly(current.value.data.map((row) => row.hourly)) : current.value.data[0]?.hourly)
      : undefined,
    latest:
      current.status === "fulfilled" && current.value
        ? (choice === "blend" ? blendPeriods(current.value.data.map((row) => row.days)) : (current.value.data[0]?.days ?? [])).map((day) => ({
            ...day,
            source: current.value?.source,
          }))
        : [],
    archiveUnavailable: old.status === "rejected",
  };
}

export function leadHistoryRows(payload: unknown, dates: string[], zone: string, asOf: Date, model = defaultArchive) {
  const source = record(record(payload).hourly);
  const hours = new Map(dates.map((date) => [date, [] as string[]]));
  const first = Date.parse(shiftDay(dates[0]!, -1) + "T00:00:00Z");
  for (let i = 0; i < (dates.length + 2) * 24; i++) {
    const when = new Date(first + i * hour);
    hours.get(dateInZone(when, zone))?.push(when.toISOString());
  }
  const days = dates.map((date) => ({ date, label: date, expectedHours: hours.get(date)?.length ?? 0 }));
  return leads.map((lead) => {
    const name = (field: string) => runField(source, field, lead, model);
    // Never display an entire day as a historical prediction if any of its represented forecast hours
    // would require a run after this request. Precipitation includes the hour ending at midnight.
    const visibleHours = new Map([...hours].filter(([, times]) => Date.parse(times.at(-1) ?? "") + hour - lead * 24 * hour <= +asOf));
    const temperatures = parseHourly(source, name("temperature_2m"), name("weather_code"));
    const water = parseHourly(source, name("precipitation"));
    const precipitation = precipitationDays(water, visibleHours);
    const parts = precipitationParts(source, name);
    const rain = precipitationDays(parts.rain, visibleHours);
    const showers = precipitationDays(parts.showers, visibleHours);
    const snowfall = precipitationDays(parts.snowfall, visibleHours);
    const timing = archivedStormTiming(temperatures, water, visibleHours, zone, parts);
    const recaps = recapDays(temperatures, visibleHours);
    const hourlyGraph = forecastHourlyReader(source, name);
    const data = coverage(temperatures, days, visibleHours, true).map((day) => {
      const hourly = hourlyGraph(visibleHours.get(day.date) ?? []);
      return {
        hourly,
        denseFog: detectedDenseFog(hourly),
        ...day,
        precipitationMm: precipitation.get(day.date) ?? null,
        rainMm: rainAndShowersMm(rain.get(day.date), showers.get(day.date)),
        snowfallCm: snowfall.get(day.date) ?? null,
        stormTiming: timing.get(day.date) ?? [],
        recap: recaps.get(day.date) ?? null,
      };
    });
    return { lead, days: data };
  });
}

/** Captured forecasts are identified by the day we saved them, not an invented model run timestamp. */
export function capturedLongLeadRows(
  captures: { retrievedAt: string; body: Uint8Array }[],
  dates: string[],
  zone: string,
  asOf: Date,
  model: Model | "auto",
) {
  const allowed = new Set(dates);
  const captured = new Map(
    [8, 9, 10].map((lead) => [
      lead,
      [] as Array<
        ReturnType<typeof parseHomeForecastDays>[number] & {
          capturedAt: string;
          recap: Pick<DayRecap, "condition" | "windKmh" | "gustKmh">;
        }
      >,
    ]),
  );
  for (const { body, retrievedAt } of captures) {
    if (!Number.isFinite(Date.parse(retrievedAt)) || Date.parse(retrievedAt) > +asOf) continue;
    const checked = dateInZone(retrievedAt, zone);
    for (const day of parseHomeForecastDays(record(JSON.parse(new TextDecoder().decode(body))), model)) {
      if (!allowed.has(day.date) || (day.high === null && day.low === null && !day.condition)) continue;
      const lead = Math.round((Date.parse(day.date) - Date.parse(checked)) / (24 * hour));
      captured.get(lead)?.push({ ...day, capturedAt: retrievedAt, recap: { condition: day.condition, windKmh: day.windKmh, gustKmh: day.gustKmh } });
    }
  }
  return [...captured].map(([lead, days]) => ({ lead, days }));
}
export async function homeForecastHistory(input: unknown, asOf = new Date()) {
  const place = parseForecastLocation(input, asOf);
  const today = dateInZone(asOf, place.timezone);
  const query = record(input);
  const published = query.forecastSource === homeNwsSource;
  const choice = published ? "auto" : forecastSource(input);
  const observations = observationSource(input);
  if (query.periodDate !== undefined) {
    const date = query.periodDate;
    const size = Number(query.periodHours ?? 1);
    if (typeof date !== "string" || !validDay(date) || date < "1940-01-01" || date > shiftDay(today, 10) || ![1, 3, 6, 12].includes(size))
      throw new WeeklyForecastEvolutionError("Choose an available date and a 1, 3, 6, or 12 hour interval.");
    const observationsOnly = query.observationsOnly === "1";
    if (published && !observationsOnly) throw new WeeklyForecastEvolutionError("Choose Daily to see Weather.gov forecast history.");
    return homePeriodHistory(place, date, size, asOf, choice, observations, observationsOnly);
  }
  const end = query.end ?? shiftDay(today, 3);
  if (typeof end !== "string" || !validDay(end) || end < "1940-01-01" || end > shiftDay(today, 10))
    throw new WeeklyForecastEvolutionError("Choose an ending date between 1940 and ten days from now.");
  const compactFields: Record<string, string[]> = {
    high: [], low: [], rain: ["rain", "showers"], snow: ["snowfall"], precip: ["precipitation"],
    wind: ["wind_speed_10m"], gust: ["wind_gusts_10m"],
  };
  const compact = typeof query.comparisonMetric === "string" && Object.hasOwn(compactFields, query.comparisonMetric)
    ? query.comparisonMetric : null;
  const count = compact ? Number(query.comparisonCount ?? 8) : 8;
  if (!Number.isInteger(count) || count < 1 || count > 56)
    throw new WeeklyForecastEvolutionError("Choose up to 56 comparison days.");
  const dates = Array.from({ length: count }, (_, i) => shiftDay(end, i + 1 - count)).filter((date) => date >= "1940-01-01");
  const compactDays = <T extends { lead: number; days: Array<object> }>(rows: T[]): T[] => compact
    ? rows.map(row => ({ ...row, days: row.days.map(day => ({ ...day, hourly: undefined, stormTiming: undefined })) }) as T)
    : rows;
  const past = dates.filter((date) => date < today);
  if (published) {
    const [actuals, forecasts] = await Promise.allSettled([
      past.length && !compact && query.includeActuals !== "0"
        ? homePastWeather({ ...place, end: past.at(-1), count: past.length, observationSource: observations }, asOf)
        : Promise.resolve({ days: [] }),
      readNwsHomeHistory(place, dates, asOf),
    ]);
    return {
      today, dates, source: homeNwsLabel,
      actuals: actuals.status === "fulfilled" ? actuals.value.days : [],
      forecasts: forecasts.status === "fulfilled" ? compactDays(forecasts.value) : [],
      archiveUnavailable: forecasts.status === "rejected",
    };
  }
  const archive = async (model: Model | "auto") => {
    const requestedFields = compact ? ["temperature_2m", "weather_code", ...compactFields[compact]!] : forecastFields;
    const fieldsByLead = leads.flatMap((lead) => requestedFields.map((field) => field + "_previous_day" + lead));
    const reply = await readOpenMeteoRange(
      sourceURL("https://previous-runs-api.open-meteo.com/v1/forecast", {
        latitude: place.latitude,
        longitude: place.longitude,
        ...(place.elevation === undefined ? {} : { elevation: place.elevation }),
        timezone: "GMT",
        models: model === "auto" ? defaultArchive : model,
        start_date: shiftDay(dates[0]!, -1),
        end_date: shiftDay([end, shiftDay(today, 7)].sort()[0]!, 1),
        hourly: fieldsByLead.join(","),
      }),
      compact && end < shiftDay(today, -10) ? 30 * 24 * 60 * 60_000 : 60 * 60_000,
    );
    return leadHistoryRows(reply, dates, place.timezone, asOf, model === "auto" ? defaultArchive : model);
  };
  const collected = async (model: Model | "auto") => {
    const first = shiftDay(dates[0]!, -10);
    const last = [today, shiftDay(end, -8)].sort()[0]!;
    const db = providerDatabase();
    const both = await Promise.allSettled([false, true].map((withVisibility) =>
      getProviderCapturesByDate(db, liveHomeForecastUrl(place, model, 12, withVisibility), place.timezone, first, last)));
    const samples = both.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    const byDay = new Map(samples.sort((a,b) => a.retrievedAt.localeCompare(b.retrievedAt))
      .map((capture) => [dateInZone(capture.retrievedAt, place.timezone), capture]));
    return capturedLongLeadRows([...byDay.values()], dates, place.timezone, asOf, model);
  };
  const [readings, forecasts, saved] = await Promise.allSettled([
    past.length && !compact && query.includeActuals !== "0"
      ? homePastWeather({ ...place, end: past.at(-1), count: past.length, observationSource: observations }, asOf)
      : Promise.resolve({ days: [] }),
    readForecastSources(choice === "auto" ? defaultArchive : choice, archive),
    readForecastSources(choice, collected),
  ]);
  const older =
    saved.status === "fulfilled"
      ? choice === "blend"
        ? [8, 9, 10].map((lead) => ({
            lead,
            days: blendPeriods(saved.value.data.map((rows) => rows.find((row) => row.lead === lead)?.days ?? []))
              .filter((day) => day.high !== null || day.low !== null || day.recap.condition)
              .map((day) => ({ ...day, capturedAt: "blend" })),
          }))
        : (saved.value.data[0] ?? [])
      : [];
  return {
    today,
    dates,
    source: forecasts.status === "fulfilled" ? forecasts.value.source : null,
    actuals: readings.status === "fulfilled" ? readings.value.days : [],
    forecasts: compactDays([
      ...(forecasts.status === "fulfilled"
        ? choice === "blend"
          ? blendHistory(forecasts.value.data)
          : (forecasts.value.data[0] ?? [])
        : leads.map((lead) => ({ lead, days: [] }))),
      ...older,
    ]),
    archiveUnavailable: forecasts.status === "rejected",
  };
}
