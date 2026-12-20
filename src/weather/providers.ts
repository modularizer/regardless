/** Live and archived sources. Fixed lead offsets are not individual issued runs. */
import { metCondition, wmoCondition } from "./conditions.js";
import { dateInZone, items, models, numberOrNull, record, sameDay, shiftDay, utcHour } from "./model.js";
import type { Metric, Place, Point, Series, WeatherParameters } from "./model.js";
import { getSource, sourceURL } from "./upstream.js";

interface DayRequest {
  latitude: number;
  longitude: number;
  timezone: string;
  date: string;
  metric: Metric;
}
const minute = 60_000;
function coords(q: DayRequest) {
  return { latitude: q.latitude, longitude: q.longitude, timezone: "GMT", start_date: shiftDay(q.date, -1), end_date: shiftDay(q.date, 1) };
}
export function parseHourly(hourly: Record<string, unknown>, key: string, codeKey?: string): Point[] {
  const values = items(hourly[key]);
  const codes = codeKey ? items(hourly[codeKey]) : [];
  const coverage = codeKey ? items(hourly[codeKey.replace("weather_code", "cloud_cover")]) : [];
  const precipitation = codeKey ? items(hourly[codeKey.replace("weather_code", "precipitation")]) : [];
  const wind = codeKey ? items(hourly[codeKey.replace("weather_code", "wind_speed_10m")]) : [];
  const probability = codeKey ? items(hourly[codeKey.replace("weather_code", "precipitation_probability")]) : [];
  const direction = codeKey ? items(hourly[codeKey.replace("weather_code", "wind_direction_10m")]) : [];
  const gust = codeKey ? items(hourly[codeKey.replace("weather_code", "wind_gusts_10m")]) : [];
  if (!values.length) return [];
  return items(hourly.time).flatMap((raw, i) => {
    const time = utcHour(raw);
    const weather = weatherParameters(
      wmoCondition(codes[i]),
      coverage[i],
      precipitation[i],
      wind[i],
      direction[i],
      gust[i],
      probability[i],
    );
    return time ? [{ time, value: numberOrNull(values[i]), ...weather }] : [];
  });
}

const recapFields = [
  "weather_code",
  "cloud_cover",
  "precipitation",
  "wind_speed_10m",
  "wind_direction_10m",
  "wind_gusts_10m",
  "precipitation_probability",
] as const;
function weatherParameters(
  condition: WeatherParameters["condition"],
  cloud: unknown,
  rain: unknown,
  wind: unknown,
  direction: unknown,
  gust: unknown,
  probability: unknown,
  daylight?: WeatherParameters["daylight"],
): Pick<Point, "weather"> {
  const cloudPercent = numberOrNull(cloud),
    precipitationMm = numberOrNull(rain),
    windKmh = numberOrNull(wind);
  const windFromDegrees = numberOrNull(direction),
    gustKmh = numberOrNull(gust),
    precipitationProbability = numberOrNull(probability);
  const weather = {
    ...(condition ? { condition } : {}),
    ...(cloudPercent !== null && cloudPercent >= 0 && cloudPercent <= 100 ? { cloudPercent } : {}),
    ...(precipitationMm !== null && precipitationMm >= 0 ? { precipitationMm } : {}),
    ...(precipitationProbability !== null && precipitationProbability >= 0 && precipitationProbability <= 100
      ? { precipitationProbability }
      : {}),
    ...(windKmh !== null && windKmh >= 0 ? { windKmh } : {}),
    ...(windFromDegrees !== null && windFromDegrees >= 0 && windFromDegrees <= 360 ? { windFromDegrees: windFromDegrees % 360 } : {}),
    ...(gustKmh !== null && gustKmh >= 0 ? { gustKmh } : {}),
    ...(daylight ? { daylight } : {}),
  };
  return Object.keys(weather).length ? { weather } : {};
}

export async function openMeteo(q: DayRequest, historical: boolean): Promise<Series[]> {
  const leads = historical ? [1, 2, 3, 4, 5, 6, 7] : [0];
  const field = (metric: string, lead: number) => metric + (lead ? "_previous_day" + lead : "");
  const fields = leads.flatMap((lead) => [...new Set([q.metric, ...recapFields])].map((metric) => field(metric, lead)));
  const url = sourceURL(historical ? "https://previous-runs-api.open-meteo.com/v1/forecast" : "https://api.open-meteo.com/v1/forecast", {
    ...coords(q),
    hourly: fields.join(","),
    models: models.map(([model]) => model).join(","),
  });
  const result = await getSource(url, historical ? 60 * minute : 15 * minute);
  const hourly = record(record(JSON.parse(result.body)).hourly);
  return models.flatMap(([model, label]) =>
    leads.map(
      (lead): Series => ({
        id: model,
        label,
        kind: historical ? "archived-lead" : "forecast",
        leadDays: lead || null,
        issuedAt: null,
        retrievedAt: result.retrievedAt,
        provider: "Open-Meteo",
        points: sameDay(
          parseHourly(hourly, field(q.metric, lead) + "_" + model, field("weather_code", lead) + "_" + model),
          q.date,
          q.timezone,
        ),
      }),
    ),
  );
}
/** The archive keys runs by UTC model initialization, not public availability. */
export async function singleRun(q: DayRequest, run: string, forecastDays = 8): Promise<Series[]> {
  const configurations = ["gfs_global", "ecmwf_ifs", "icon_global", "gem_global", "jma_gsm", "ukmo_global_deterministic_10km"];
  // Short-range model configurations reject requests beyond their supported horizon.
  const ids = forecastDays > 8 ? configurations.slice(0, 2) : configurations;
  const url = sourceURL("https://single-runs-api.open-meteo.com/v1/forecast", {
    latitude: q.latitude,
    longitude: q.longitude,
    timezone: "GMT",
    hourly: [...new Set([q.metric, ...recapFields])].join(","),
    run: run.slice(0, 16),
    models: ids.join(","),
    forecast_days: forecastDays,
  });
  const result = await getSource(url, 120 * minute);
  const hourly = record(record(JSON.parse(result.body)).hourly);
  return models.slice(0, ids.length).map(
    ([model, label], i): Series => ({
      id: model,
      label,
      kind: "archived-run",
      leadDays: null,
      issuedAt: null,
      initializedAt: run,
      retrievedAt: result.retrievedAt,
      provider: "Open-Meteo Single Runs",
      points: sameDay(parseHourly(hourly, q.metric + "_" + ids[i], "weather_code_" + ids[i]), q.date, q.timezone),
    }),
  );
}
export async function era5(q: DayRequest): Promise<Series> {
  const today = dateInZone(new Date(), "UTC");
  const end = shiftDay(q.date, 1);
  const url = sourceURL("https://archive-api.open-meteo.com/v1/archive", {
    ...coords(q),
    end_date: end < today ? end : shiftDay(today, -1),
    hourly: q.metric,
    models: "era5",
  });
  const result = await getSource(url, 120 * minute);
  return {
    id: "era5",
    label: "ERA5 reference",
    kind: "reanalysis",
    leadDays: null,
    issuedAt: null,
    retrievedAt: result.retrievedAt,
    provider: "Copernicus / Open-Meteo",
    points: sameDay(parseHourly(record(record(JSON.parse(result.body)).hourly), q.metric), q.date, q.timezone),
  };
}
export async function metNorway(q: DayRequest): Promise<Series> {
  const url = sourceURL("https://api.met.no/weatherapi/locationforecast/2.0/compact", {
    lat: q.latitude.toFixed(4),
    lon: q.longitude.toFixed(4),
  });
  const result = await getSource(url, 30 * minute);
  const properties = record(record(JSON.parse(result.body)).properties);
  const metric = q.metric;
  const points = items(properties.timeseries).flatMap((entry): Point[] => {
    const sample = record(entry);
    const time = utcHour(sample.time);
    if (!time) return [];
    const data = record(sample.data);
    const instant = record(record(data.instant).details);
    const next = record(data.next_1_hours);
    const symbol = record(next.summary).symbol_code;
    const condition = metCondition(symbol);
    const gustMs = numberOrNull(instant.wind_speed_of_gust);
    const dayToken = typeof symbol === "string" ? symbol.split("_")[1] : undefined;
    const daylight = dayToken === "polartwilight" ? "twilight" : dayToken === "day" || dayToken === "night" ? dayToken : undefined;
    const windMs = numberOrNull(instant.wind_speed);
    const weather = weatherParameters(
      condition,
      instant.cloud_area_fraction,
      record(next.details).precipitation_amount,
      windMs === null ? null : windMs * 3.6,
      instant.wind_from_direction,
      gustMs === null ? null : gustMs * 3.6,
      record(next.details).probability_of_precipitation,
      daylight,
    );
    if (metric === "precipitation") {
      // MET's next-hour total ends an hour later; Open-Meteo timestamps hour-ending totals.
      return [
        {
          time: new Date(Date.parse(time) + 3_600_000).toISOString(),
          value: numberOrNull(record(next.details).precipitation_amount),
          ...weather,
        },
      ];
    }
    const value = numberOrNull(instant[metric === "temperature_2m" ? "air_temperature" : "wind_speed"]);
    return [{ time, value: metric === "wind_speed_10m" && value !== null ? value * 3.6 : value, ...weather }];
  });
  // A product update timestamp is not the underlying model initialization.
  return {
    id: "met",
    label: "MET Norway",
    kind: "forecast",
    leadDays: null,
    issuedAt: null,
    retrievedAt: result.retrievedAt,
    provider: "MET Norway",
    points: sameDay(points, q.date, q.timezone),
  };
}

/** Read a previously saved single-station report without assigning it to the current place. */
export function parseStation(body: string, metric: Metric, stationId: string): Point[] {
  const rows = body.split(/\r?\n/);
  if (rows[0] !== "station,valid,tmpc,sknt,p01i") throw new Error("Unexpected station data");
  const points = new Map<string, Point>();
  for (const row of rows.slice(1)) {
    const [station, t, temp, wind, rain] = row.split(",");
    if (station !== stationId || !t || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t)) continue;
    const raw = metric === "temperature_2m" ? temp : metric === "wind_speed_10m" ? wind : rain;
    // Trace is not a literal zero or a measurable amount.
    if (!raw || !/^-?\d+(\.\d+)?$/.test(raw)) continue;
    const value = Number(raw) * (metric === "temperature_2m" ? 1 : metric === "wind_speed_10m" ? 1.852 : 25.4);
    const instant = Date.parse(t.replace(" ", "T") + ":00Z");
    if (!Number.isFinite(instant)) continue;
    const hour = new Date(Math.round(instant / 3_600_000) * 3_600_000).toISOString();
    const previous = points.get(hour);
    if (!previous || Math.abs(Date.parse(previous.time) - Date.parse(hour)) > Math.abs(instant - Date.parse(hour))) {
      points.set(hour, { time: new Date(instant).toISOString(), value });
    }
  }
  return [...points.values()];
}
export async function places(name: string): Promise<Place[]> {
  const result = await getSource(
    sourceURL("https://geocoding-api.open-meteo.com/v1/search", { name, count: 8, language: "en", format: "json" }),
    24 * 60 * minute,
  );
  return items(record(JSON.parse(result.body)).results).flatMap((raw): Place[] => {
    const place = record(raw);
    const latitude = numberOrNull(place.latitude);
    const longitude = numberOrNull(place.longitude);
    if (typeof place.name !== "string" || latitude === null || longitude === null || typeof place.timezone !== "string") return [];
    const region = [place.admin1, place.country].filter((x) => typeof x === "string").join(", ");
    const population = numberOrNull(place.population);
    const featureCode = typeof place.feature_code === "string" && /^[A-Z0-9]{2,8}$/.test(place.feature_code)
      ? place.feature_code : null;
    return [{ name: place.name, region, latitude, longitude, timezone: place.timezone,
      ...(population !== null && Number.isSafeInteger(population) && population > 0 ? { population } : {}),
      ...(featureCode ? { featureCode } : {}),
    }];
  });
}
