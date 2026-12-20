/** Immutable earlier forecast vintages for this local hour; never substitute forecasts for observations. */
import type { WeeklyPayload } from "./weekly-forecast-domain.js";
import { models, record, dateInZone } from "../weather/model.js";
import { parseHourly } from "../weather/providers.js";
import { nearbyStationSeries } from "../weather/nearby-station-series.js";
import { modelFields, type Model } from "./home-weather-sources.js";
import { nwsSource, parseNws } from "../weather/nws.js";

export class CurrentForecastHistoryError extends Error {
  readonly status = 400;
}
const hour = 3_600_000,
  maxAge = 2 * hour,
  unit = "°C" as const;
export type CurrentMetric = "temperature_2m" | "apparent_temperature";
type Metric = CurrentMetric;
export type CurrentPlace = { latitude: number; longitude: number; timezone: string };
export interface CurrentMeasurement {
  temperature: number;
  observedAt: string;
  kind: "observation";
  provenance: "measured" | "reported";
  source: string;
  provider: string;
  retrievedAt?: string;
}
type Place = CurrentPlace;
export type CurrentPayload = WeeklyPayload & { model?: Model | "auto" };
interface PersonalReading {
  kind: string;
  validAt: string;
  recordedAt: string;
  measurements: { temperatureC?: number | null; apparentTemperatureC?: number | null };
}
export interface CurrentReaders {
  station?: typeof nearbyStationSeries;
  personal?(place: Place & { date: string }): Promise<{ entries: readonly PersonalReading[] }>;
  saved?(place: Place, first: Date, last: Date, asOf: Date, metric: Metric): Promise<{ snapshots: CurrentPayload[]; unreadable: number }>;
}
type Vintage = { label: string; value: number | null; validAt: string; retrievedAt: string; issuedAt: string | null; captureId: string };
type Source = { id: string; label: string; provider: string; provenance: "provider-forecast" | "model-derived"; vintages: Vintage[] };
function coordinates(value: unknown, max: number) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(number) || Math.abs(number) > max) throw new CurrentForecastHistoryError("Enter valid coordinates.");
  return number;
}
function placeOf(input: unknown): Place & { metric: Metric } {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new CurrentForecastHistoryError("Enter a location and its time zone.");
  const data = record(input);
  if (
    Object.keys(data).some((key) => !["latitude", "longitude", "timezone", "metric"].includes(key)) ||
    typeof data.timezone !== "string" ||
    data.timezone.length > 64 ||
    !data.timezone.trim()
  )
    throw new CurrentForecastHistoryError("Enter a location and its time zone.");
  const metric = data.metric ?? "temperature_2m";
  if (metric !== "temperature_2m" && metric !== "apparent_temperature")
    throw new CurrentForecastHistoryError("Choose temperature or feels-like temperature.");
  const timezone = data.timezone.trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new CurrentForecastHistoryError("Choose a valid time zone.");
  }
  return { latitude: coordinates(data.latitude, 90), longitude: coordinates(data.longitude, 180), timezone, metric };
}
function localHour(now: Date, timezone: string) {
  // Absolute arithmetic retains the offset during the repeated fall-back hour.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const m = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const s = Number(parts.find((part) => part.type === "second")?.value ?? 0);
  return new Date(now.getTime() - m * 60_000 - s * 1000 - now.getUTCMilliseconds());
}
function temperature(value: unknown, metric: Metric): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= -120 && value <= (metric === "apparent_temperature" ? 100 : 80);
}
function reading(
  source: string,
  provider: string,
  observedAt: string,
  value: unknown,
  metric: Metric,
  provenance: CurrentMeasurement["provenance"],
  retrievedAt?: string,
): CurrentMeasurement[] {
  return temperature(value, metric)
    ? [{ temperature: value, observedAt, kind: "observation", provenance, source, provider, ...(retrievedAt ? { retrievedAt } : {}) }]
    : [];
}
async function measuredNow(place: Place, now: Date, readers: CurrentReaders, metric: Metric) {
  const readStation = readers.station ?? ((input: Parameters<typeof nearbyStationSeries>[0]) => nearbyStationSeries(input, now));
  const dates = [...new Set([dateInZone(now, place.timezone), dateInZone(new Date(now.getTime() - maxAge), place.timezone)])];
  const jobs = dates.flatMap((date) => [
    ...(metric === "temperature_2m"
      ? [
          readStation({ ...place, date, metric }).then((row) =>
            row
              ? row.points.flatMap((point) =>
                  reading(row.label, row.provider, point.time, point.value, metric, "measured", row.retrievedAt),
                )
              : [],
          ),
        ]
      : []),
    ...(readers.personal
      ? [
          readers
            .personal({ ...place, date })
            .then((result) =>
              result.entries.flatMap((entry) =>
                entry.kind === "observation"
                  ? reading(
                      "Your weather log",
                      "Personal observation",
                      entry.validAt,
                      entry.measurements[metric === "temperature_2m" ? "temperatureC" : "apparentTemperatureC"],
                      metric,
                      "reported",
                      entry.recordedAt,
                    )
                  : [],
              ),
            ),
        ]
      : []),
  ]);
  const result = await Promise.allSettled(jobs);
  const current =
    result
      .flatMap((job) => (job.status === "fulfilled" ? job.value : []))
      .filter((item) => {
        const age = now.getTime() - Date.parse(item.observedAt);
        return age >= 0 && age <= maxAge;
      })
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0] ?? null;
  return { current, readFailure: result.some((item) => item.status === "rejected") };
}
function priorPoint(points: readonly { time: string; value: number | null }[], target: number) {
  return points
    .filter((p) => {
      const delta = target - Date.parse(p.time);
      return delta >= 0 && delta < hour;
    })
    .sort((a, b) => b.time.localeCompare(a.time))[0];
}
async function capturesForNow(
  saved: NonNullable<CurrentReaders["saved"]>,
  place: Place,
  target: Date,
  metric: Metric,
): Promise<{ sources: Source[]; partial: boolean }> {
  const first = new Date(target.getTime() - hour + 1);
  const sample = await saved(place, first, target, target, metric);
  const localLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: place.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const groups = new Map<string, Source>();
  let partial = Boolean(sample.unreadable);
  function add(
    id: string,
    label: string,
    provider: string,
    captureId: string,
    retrievedAt: string,
    issuedAt: string | null,
    point: ReturnType<typeof priorPoint>,
  ) {
    if (!point) return;
    const chronology = issuedAt !== null && Date.parse(issuedAt) <= Date.parse(retrievedAt) ? issuedAt : null;
    const group: Source = groups.get(id) ?? {
      id,
      label,
      provider,
      provenance: metric === "apparent_temperature" ? "model-derived" : "provider-forecast",
      vintages: [],
    };
    group.vintages.push({
      label: localLabel.format(chronology ? new Date(chronology) : new Date(retrievedAt)),
      value: temperature(point.value, metric) ? point.value : null,
      validAt: point.time,
      retrievedAt,
      issuedAt: chronology,
      captureId,
    });
    groups.set(id, group);
  }
  for (const row of sample.snapshots) {
    const { captureId, retrievedAt, body, family, model } = row;
    const retrieved = Date.parse(retrievedAt);
    if (!captureId || !Number.isFinite(retrieved) || retrieved > +target) continue;
    try {
      if (family === nwsSource) {
        if (metric === "apparent_temperature") continue;
        const parsed = parseNws(body, metric);
        if (parsed.issuedAt !== null && Date.parse(parsed.issuedAt) > target.getTime()) continue;
        add(
          nwsSource,
          "Weather.gov",
          "National Weather Service",
          captureId,
          retrievedAt,
          parsed.issuedAt,
          priorPoint(parsed.points, +target),
        );
      } else {
        const hourly = record(record(JSON.parse(body)).hourly);
        if (model === "auto") {
          add(
            "open-meteo-auto",
            "Open-Meteo · Automatic",
            "Open-Meteo",
            captureId,
            retrievedAt,
            null,
            priorPoint(parseHourly(hourly, metric), +target),
          );
        } else
          for (const [id, label] of models) {
            if (model && id !== model) continue;
            const point = priorPoint(
              model ? parseHourly(modelFields(hourly, model), metric) : parseHourly(hourly, metric + "_" + id),
              +target,
            );
            add(id, label, "Open-Meteo", captureId, retrievedAt, null, point);
          }
      }
    } catch {
      partial = true;
    }
  }
  const sources = [...groups.values()].filter((group) => group.vintages.some((point) => point.value !== null));
  for (const group of sources) {
    group.vintages.sort((a, b) => (a.issuedAt ?? a.retrievedAt).localeCompare(b.issuedAt ?? b.retrievedAt));
    group.vintages = group.vintages.slice(-8);
    const counts = new Map<string, number>();
    for (const vintage of group.vintages) {
      const base = vintage.label,
        occurrence = (counts.get(base) ?? 0) + 1;
      counts.set(base, occurrence);
      if (occurrence > 1) vintage.label = base + " · #" + occurrence;
    }
  }
  sources.sort((a, b) => (a.id === nwsSource ? -1 : b.id === nwsSource ? 1 : a.label.localeCompare(b.label)));
  return { sources, partial };
}

export async function currentForecastHistoryWith(input: unknown, now: Date, readers: CurrentReaders) {
  const { metric, ...place } = placeOf(input);
  if (!Number.isFinite(now.getTime())) throw new CurrentForecastHistoryError("A valid time is required.");
  const target = localHour(now, place.timezone),
    targetAt = target.toISOString();
  const targetLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: place.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(target);
  const [measured, archive] = await Promise.all([
    measuredNow(place, now, readers, metric),
    readers.saved
      ? capturesForNow(readers.saved, place, target, metric).catch(() => ({ sources: [], partial: true }))
      : { sources: [], partial: false },
  ]);
  const { current } = measured;
  const observed = current && Date.parse(current.observedAt) >= target.getTime() ? current.temperature : null;
  const notices: string[] = [];
  if (!current)
    notices.push(
      metric === "apparent_temperature"
        ? "No reported feels-like temperature is available for this location in the last two hours."
        : "No measured temperature is available for this location in the last two hours.",
    );
  else if (observed === null) notices.push("The most recent measurement is from an earlier hour and is not plotted as this hour’s actual.");
  if (!readers.saved) notices.push("Enable the local forecast archive to compare earlier captures.");
  else if (!archive.sources.length)
    notices.push(
      metric === "apparent_temperature"
        ? "No earlier feels-like forecasts were captured for this hour and location."
        : "No earlier forecast captures are available for this target hour and location.",
    );
  if (archive.partial) notices.push("Some archived data couldn’t be read.");
  if (measured.readFailure) notices.push("An observation source couldn’t be read.");
  return {
    asOf: now.toISOString(),
    targetAt,
    targetLabel,
    metric,
    unit,
    current,
    sources: archive.sources.map((source) => ({
      ...source,
      component: {
        type: "forecast-comparison" as const,
        heading: source.label + (metric === "apparent_temperature" ? " · model-derived feels-like forecasts" : " · earlier forecasts"),
        target: targetLabel,
        unit,
        forecasts: source.vintages.map(({ label, value }) => ({ label, value })),
        observed,
      },
    })),
    notices,
  };
}
