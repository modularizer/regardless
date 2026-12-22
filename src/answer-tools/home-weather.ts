import { comparisonYears } from "../../public/weather-path.js";
import { homeLightningReports } from "./home-lightning-reports.js";
import { homeNwsForecast, homeNwsSource } from "./home-weather-gov.js";
import { daylightWindows, forecastSkyLight } from "../astronomy/day.js";
/** Public, read-only forecast and historical comparison; neither accesses the personal archive. */
import {
  agreement,
  average,
  blendDates,
  forecastSource,
  groupedBy,
  modelFields,
  observationSource,
  readForecastSources,
  type Model,
} from "./home-weather-sources.js";
import { blendForecastHourly, blendSnowpack, detectedDenseFog, forecastHourlyReader, fogVisibilityKm, groundSnowGainMm, localDaySnowfallCm, snowpackWindow, rainAndShowersMm, observedHourly, type ForecastHourly } from "./forecast-periods.js";
import { liveStormTiming, sharedStormTiming } from "./storm-timing.js";
import { wmoCondition } from "../weather/conditions.js";
import { dateInZone, items, record, sameDay, shiftDay, validDay } from "../weather/model.js";
import { browserOfflineArchive, ProviderArchiveError } from "../weather/provider-archive.js";
import { dailyAggregateGaps, parseDailyAggregate, runDailyAggregate, findIndexedDays, readWeatherDays, saveWeatherDays, measuredDailySnowSeries, snowSearchSeries, type DailyPlace } from "../weather/daily-weather-index.js";
import { homeDailyTemperature, homeSnowMeasurements, searchDailyPrecipitation } from "./home-snow-measurements.js";
import { homeStationObservations } from "./home-station-observations.js";
import { readOpenMeteoRange } from "../weather/open-meteo-range.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import { parseForecastLocation, parseWeeklyLocation, WeeklyForecastEvolutionError, type ForecastLocation } from "../weather/location-query.js";

const dayFields = "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code";
const windDayFields = dayFields + ",wind_speed_10m_max,wind_gusts_10m_max";
const number = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

function days(input: unknown, includeAmounts = false) {
  const d = record(input);
  return items(d.time).flatMap((date, i) =>
    typeof date === "string" && validDay(date)
      ? [
          {
            date,
            high: number(items(d.temperature_2m_max)[i]),
            low: number(items(d.temperature_2m_min)[i]),
            precipitationMm: number(items(d.precipitation_sum)[i]),
            ...(includeAmounts ? {
              rainMm: d.showers_sum === undefined ? number(items(d.rain_sum)[i]) :
                rainAndShowersMm(items(d.rain_sum)[i], items(d.showers_sum)[i]),
              snowfallCm: number(items(d.snowfall_sum)[i]),
            } : {}),
            condition: wmoCondition(items(d.weather_code)[i]) ?? null,
            windKmh: number(items(d.wind_speed_10m_max)[i]),
            gustKmh: number(items(d.wind_gusts_10m_max)[i]),
          },
        ]
      : [],
  );
}

export function liveHomeForecastUrl(place: ForecastLocation, model: Model | "auto", count = 12, visibility = false) {
  return sourceURL("https://api.open-meteo.com/v1/forecast", {
    ...place,
    ...(model === "auto" ? {} : { models: model }),
    timeformat: "iso8601",
    current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_gusts_10m",
    daily: windDayFields + ",rain_sum,showers_sum,snowfall_sum",
    hourly: "temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,precipitation,snow_depth,wind_direction_10m,rain,showers,snowfall" + (visibility ? ",visibility" : ""),
    forecast_days: count,
  });
}

async function readHomeForecast(place: ForecastLocation, model: Model | "auto") {
  const request = async (count: number) => {
    try {
      return await getSource(liveHomeForecastUrl(place, model, count, true), 15 * 60_000);
    } catch (error) {
      // Models without this optional variable still provide the base forecast.
      if (error instanceof Error && error.message === "api.open-meteo.com returned 400")
        return getSource(liveHomeForecastUrl(place, model, count), 15 * 60_000);
      throw error;
    }
  };
  // Request the following midnight for snow-depth gain on the tenth upcoming day.
  const response = await request(12).catch((error: unknown) => {
    if (error instanceof Error && error.message === "api.open-meteo.com returned 400") return request(8);
    throw error;
  });
  const data = record(JSON.parse(response.body));
  const current = modelFields(data.current, model);
  const hourly = modelFields(data.hourly, model);
  const units = modelFields(data.hourly_units, model);
  const snowDepth = units.snow_depth === "m" ? items(hourly.snow_depth) : [];
  const condition = wmoCondition(current.weather_code) ?? null;
  const reported = number(data.elevation);
  return {
    stale: response.stale === true,
    retrievedAt: response.retrievedAt,
    terrainElevationM: reported !== null && reported >= -500 && reported <= 9_000 ? reported : null,
    current: {
      temperature: number(current.temperature_2m),
      apparentTemperature: number(current.apparent_temperature),
      windKmh: number(current.wind_speed_10m),
      gustKmh: number(current.wind_gusts_10m),
      condition:
        current.is_day === 0 && condition === "clear"
          ? "night"
          : current.is_day === 0 && condition === "partlyCloudy"
            ? "partlyCloudyNight"
            : condition,
      daylight: current.is_day === 1 ? "day" : current.is_day === 0 ? "night" : null,
      time: typeof current.time === "string" ? current.time : null,
    },
    days: parseHomeForecastDays(data, model),
    hours: items(hourly.time).flatMap((time, index) =>
      typeof time === "string" && /T[0-2]\d:00$/.test(time)
        ? [
            {
              time,
              temperature: number(items(hourly.temperature_2m)[index]),
              condition: wmoCondition(items(hourly.weather_code)[index]) ?? null,
              windKmh: number(items(hourly.wind_speed_10m)[index]),
              gustKmh: number(items(hourly.wind_gusts_10m)[index]),
              windFromDegrees: number(items(hourly.wind_direction_10m)[index]),
              rainMm: rainAndShowersMm(items(hourly.rain)[index], items(hourly.showers)[index]),
              snowfallCm: number(items(hourly.snowfall)[index]),
              visibilityKm: fogVisibilityKm(items(hourly.visibility)[index], items(hourly.weather_code)[index]),
              precipitationMm: number(items(hourly.precipitation)[index]),
              snowDepthMm: groundSnowGainMm(0, snowDepth[index]),
            },
          ]
        : [],
    ),
  };
}

/** Parse live or archived home snapshots through the same schema and units. */
export function parseHomeForecastDays(data: Record<string, unknown>, model: Model | "auto") {
  const hourly = modelFields(data.hourly, model);
  const daily = modelFields(data.daily, model);
  const units = modelFields(data.hourly_units, model);
  const depths = new Map<string, unknown>();
  if (units.snow_depth === "m") {
    const values = items(hourly.snow_depth);
    for (const [i, time] of items(hourly.time).entries()) {
      if (typeof time === "string" && time.endsWith("T00:00")) depths.set(time.slice(0, 10), values[i]);
    }
  }
  const hourlyGraph = forecastHourlyReader(hourly);
  const dailyIndex = new Map(items(daily.time).map((day, i) => [day, i]));
  return days(daily)
    .slice(0, 11)
    .map((day) => {
      const i = dailyIndex.get(day.date)!;
      const hours = hourlyGraph(Array.from({ length: 24 }, (_, h) => day.date + "T" + String(h).padStart(2, "0") + ":00"));
      const next = shiftDay(day.date, 1);
      const snowpack = snowpackWindow(depths.get(day.date), depths.get(next));
      const snowfallCm = localDaySnowfallCm(day.date, items(hourly.time), items(hourly.snowfall),
        typeof data.timezone === "string" ? data.timezone : undefined) ??
        number(items(daily.snowfall_sum)[i]);
      return {
        ...day,
        rainMm: rainAndShowersMm(items(daily.rain_sum)[i], items(daily.showers_sum)[i]),
        snowfallCm,
        snowAccumulationMm: snowpack ? Math.max(0, snowpack.changeMm) : null,
        snowpack,
        stormTiming: liveStormTiming(hourly, day.date),
        hourly: hours,
        denseFog: detectedDenseFog(hours),
      };
    });
}

export function sharedWindBearing(values: Array<number | null>) {
  const angles = values.filter((value): value is number => value !== null && Number.isFinite(value) && value >= 0 && value <= 360)
    .map(value => value * Math.PI / 180);
  if (!angles.length) return null;
  const x = angles.reduce((sum, angle) => sum + Math.cos(angle), 0);
  const y = angles.reduce((sum, angle) => sum + Math.sin(angle), 0);
  return Math.hypot(x, y) / angles.length < 0.45 ? null : (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export async function homeForecast(input: unknown, now = new Date()) {
  const place = parseForecastLocation(input, now);
  if (record(input).forecastSource === homeNwsSource) return homeNwsForecast(place, now);
  const choice = forecastSource(input);
  const { source, data } = await readForecastSources(choice, (model) => readHomeForecast(place, model));
  const skyLight = (date: string) => {
    try {
      return forecastSkyLight({ ...place, date });
    } catch {
      return { daylight: [], moonlight: [], moonPhases: [] };
    }
  };
  if (choice !== "blend") {
    const forecast = data[0]!;
    return { source, ...forecast, days: forecast.days.map((day) => ({ ...day, ...skyLight(day.date) })) };
  }
  const currents = data.map((model) => model.current);
  const time =
    currents
      .map((sample) => sample.time)
      .filter((stamp): stamp is string => stamp !== null)
      .sort()
      .at(-1) ?? null;
  const synchronized = time === null ? [] : currents.filter((sample) => sample.time === time);
  const stale = data.filter(model => model.stale);
  return {
    source,
    stale: stale.length > 0,
    terrainElevationM: data.every(model => model.terrainElevationM === data[0]?.terrainElevationM)
      ? data[0]?.terrainElevationM ?? null : null,
    retrievedAt: (stale.length ? stale : data).map(model => model.retrievedAt).sort()[0] ?? null,
    current: {
      time,
      temperature: average(synchronized.map((point) => point.temperature)),
      apparentTemperature: average(synchronized.map((point) => point.apparentTemperature)),
      windKmh: average(synchronized.map((point) => point.windKmh)),
      gustKmh: average(synchronized.map((point) => point.gustKmh)),
      condition: agreement(synchronized.map((point) => point.condition)),
      daylight: agreement(synchronized.map((point) => point.daylight)),
    },
    days: blendDates(data.map((model) => model.days)).map(({ readings, ...day }) => {
      const hourly = blendForecastHourly(readings.map((point) => point.hourly));
      const snowfallCm = average(readings.map((point) => point.snowfallCm));
      const snowpack = blendSnowpack(readings.map((point) => point.snowpack));
      return {
        ...day,
        condition: agreement(readings.map((point) => point.condition)),
        rainMm: average(readings.map((point) => point.rainMm)),
        windKmh: average(readings.map((point) => point.windKmh)),
        gustKmh: average(readings.map((point) => point.gustKmh)),
        snowfallCm,
        snowAccumulationMm: snowpack ? Math.max(0, snowpack.changeMm) : null,
        snowpack,
        stormTiming: sharedStormTiming(readings.map((point) => point.stormTiming)),
        hourly,
        denseFog: detectedDenseFog(hourly),
        ...skyLight(day.date),
      };
    }),
    hours: groupedBy(
      data.map((model) => model.hours),
      (point) => point.time,
    ).map(([time, points]) => ({
      time,
      temperature: average(points.map((point) => point.temperature)),
      condition: agreement(points.map((point) => point.condition)),
      windKmh: average(points.map((point) => point.windKmh)),
      gustKmh: average(points.map((point) => point.gustKmh)),
      windFromDegrees: sharedWindBearing(points.map((point) => point.windFromDegrees)),
      rainMm: average(points.map((point) => point.rainMm)),
      snowfallCm: average(points.map((point) => point.snowfallCm)),
      precipitationMm: average(points.map((point) => point.precipitationMm)),
      snowDepthMm: average(points.map((point) => point.snowDepthMm)),
    })),
  };
}

const anniversary = (date: string, years: number) => String(Number(date.slice(0, 4)) - years) + date.slice(4);

export function compareWeatherDates(input: unknown, date: string) {
  const byDate = new Map(days(input).map((day) => [day.date, day]));
  const selected = [1, 2, 5, 10, 20].map((yearsAgo) => {
    const candidate = anniversary(date, yearsAgo);
    return { yearsAgo, date: validDay(candidate) ? candidate : null, weather: byDate.get(candidate) ?? null };
  });
  const decade = Array.from({ length: 10 }, (_, i) => byDate.get(anniversary(date, i + 1)));
  const mean = (field: "high" | "low" | "precipitationMm") => {
    const sample = decade.map((d) => d?.[field]).filter((v): v is number => typeof v === "number");
    return { value: sample.length ? sample.reduce((sum, n) => sum + n, 0) / sample.length : null, count: sample.length };
  };
  return { selected, decade: { high: mean("high"), low: mean("low"), precipitationMm: mean("precipitationMm") } };
}

export async function homeWeatherAnniversaries(input: unknown, now = new Date()) {
  const place = parseWeeklyLocation(input, now);
  const today = dateInZone(now, place.timezone);
  const date = record(input).date ?? today;
  // Only past anniversaries are requested, even when the selected date is a near-term forecast.
  if (typeof date !== "string" || !validDay(date) || date < "1940-01-01" || date > shiftDay(today, 10))
    throw new WeeklyForecastEvolutionError("Choose a date from 1940 through the next 10 days.");
  const { columns: size, start: first, years: requestedYears } = record(input);
  const width = size === undefined ? 1 : Number(size);
  if (!Number.isInteger(width) || (first === undefined ? ![1, 7].includes(width) : width < 1 || width > 12))
    throw new WeeklyForecastEvolutionError("Choose up to twelve adjacent dates.");
  const start = first === undefined ? shiftDay(date, -Math.floor(width / 2)) : first;
  if (typeof start !== "string" || !validDay(start) || start > date || shiftDay(start, width - 1) < date)
    throw new WeeklyForecastEvolutionError("Choose a window containing the comparison date.");
  const columns = Array.from({ length: width }, (_, i) => shiftDay(start, i));
  const grid = width > 1 || first !== undefined;
  // One bounded range per offset. Day mapping is independent of array position, so missing
  // leap days do not slide the rest of a row over by one column.
  const anchorYear=Number(date.slice(0,4));
  const years=comparisonYears(requestedYears,anchorYear);
  if(requestedYears!==undefined && (!grid || !years))throw new WeeklyForecastEvolutionError("Choose up to twelve earlier years from 1940 onward.");
  const offsets = years ? years.map(year=>anchorYear-year) : [...Array.from({length:10},(_,i)=>i+1),20];
  const ranges = offsets.flatMap(offset => {
    const dates = columns.map(column => anniversary(column, offset)).filter(day => validDay(day) && day >= "1940-01-01");
    return dates.length ? [[dates[0]!, dates.at(-1)!]] : [];
  });
  const response = ranges.length ? await getSource(
    sourceURL("https://archive-api.open-meteo.com/v1/archive", {
      latitude: ranges.map(() => place.latitude).join(","),
      longitude: ranges.map(() => place.longitude).join(","),
      timezone: place.timezone,
      models: "era5",
      daily: "temperature_2m_max,temperature_2m_min,precipitation_sum" + (grid ? ",weather_code" : ""),
      start_date: ranges.map(([first]) => first).join(","),
      end_date: ranges.map(([, last]) => last).join(","),
    }),
    24 * 60 * 60_000,
  ) : null;
  const payload: unknown = response ? JSON.parse(response.body) : [];
  const daily = (Array.isArray(payload) ? payload : [payload]).map((row: unknown) => record(record(row).daily));
  const fields = ["time", "temperature_2m_max", "temperature_2m_min", "precipitation_sum", "weather_code"] as const;
  const combined = Object.fromEntries(fields.map(key => [key, daily.flatMap(row =>
    items(row.time).map((_, i) => items(row[key])[i] ?? null),
  )]));
  const selected = compareWeatherDates(combined, date);
  if (!grid) return { date, source: "ERA5 via Open-Meteo", ...selected };
  const byDate = new Map(days(combined).map(day => [day.date, day]));
  const rows = offsets.filter(yearsAgo=>anchorYear-yearsAgo>=1940).map(yearsAgo => ({
    yearsAgo,
    year: Number(date.slice(0, 4)) - yearsAgo,
    cells: columns.map(column => {
      const older = anniversary(column, yearsAgo);
      return validDay(older) ? { date: older, weather: byDate.get(older) ?? null } : { date: null, weather: null };
    }),
  }));
  return { date, source: "ERA5 via Open-Meteo", ...selected, columns, rows };
}

/** At most eight past dates in the selected location’s calendar, with explicit provenance per day. */
function clearDaylight(place: ForecastLocation, date: string, visibility: { time: string; condition?: string }[]): boolean | null {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: place.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const windows = daylightWindows({ ...place, date });
  const span = windows.reduce((sum, piece) => sum + piece.to - piece.from, 0);
  if (!span) return false;
  const hours = new Map<number, boolean>();
  for (const entry of visibility) {
    if (!entry.condition || dateInZone(entry.time, place.timezone) !== date) continue;
    const [h = 0, m = 0] = time.format(new Date(entry.time)).split(":").map(Number);
    const at = (h * 60 + m) / 1440;
    if (windows.some(piece => at >= piece.from && at < piece.to)) hours.set(h, /^(?:sunny|clear|mostlyClear)$/i.test(entry.condition));
  }
  if (hours.size < Math.max(3, Math.ceil(span * 12))) return null;
  return [...hours.values()].filter(Boolean).length / hours.size >= 0.75;
}

/** Provider reads use calendar-year buckets. Filter dates only after the shared, reusable index. */
async function indexedStationDays<T extends { date: string }>(
  place: DailyPlace, start: string, end: string, yesterday: string, series: string, now: Date,
  read: (first: string, through: string) => Promise<{ days: T[]; sourceUnavailable?: boolean }>,
) {
  const all: T[] = [];
  let sourceUnavailable = false;
  for (let year = Number(start.slice(0, 4)); year <= Number(end.slice(0, 4)); year++) {
    const first = year + "-01-01", last = year + "-12-31";
    const through = last < yesterday ? last : yesterday;
    const requestedThrough = end < through ? end : through;
    let selected = await readWeatherDays<T>(place, series, first, requestedThrough);
    if (!selected) {
      const reply = await read(first, through);
      selected = reply.days;
      if (reply.sourceUnavailable) sourceUnavailable = true;
      else await saveWeatherDays(place, series, first, through,
        last < shiftDay(yesterday, -10) ? null : new Date(+now + 12 * 60 * 60_000), selected);
    }
    all.push(...selected.filter(day => day.date >= start && day.date <= end));
  }
  return { days: all, sourceUnavailable };
}

async function loadEra5Days(place: DailyPlace, first: string, through: string) {
  const data = await readOpenMeteoRange(sourceURL("https://archive-api.open-meteo.com/v1/archive", {
    ...place, models:"era5", daily:windDayFields + ",rain_sum,snowfall_sum", start_date:first, end_date:through,
  }), 60 * 60_000, {timeout:18_000,maxBytes:2_000_000});
  return days(data.daily,true)
    .map(day=>({...day,kind:"estimate",source:"ERA5 historical estimate"}))
    .filter(day=>[day.high,day.low,day.precipitationMm,day.windKmh].some(Number.isFinite));
}

async function indexedEra5Days(place: DailyPlace, start: string, end: string, yesterday: string, now: Date) {
  // ERA5 arrives several days later. A checked window must not imply data after publication.
  const available = shiftDay(yesterday,-6);
  if (start > available) return { days: [], sourceUnavailable: false };
  return indexedStationDays(place,start,end < available ? end : available,available, "estimate:era5:v1",now,async(first,through)=>{
    const normalized=await loadEra5Days(place,first,through);
    return {days:normalized,sourceUnavailable:normalized.length===0};
  });
}

/** Fetch adjacent uncovered years in bounded batches and rebuild only those indexed buckets. */
export async function fillEra5AggregateGaps(place: DailyPlace, gaps: {from:string;until:string}[], yesterday: string, now: Date) {
  const available=shiftDay(yesterday,-6);
  const groups:{first:string;through:string}[][]=[];
  for(const gap of [...gaps].sort((a,b)=>b.from.localeCompare(a.from))) {
    const year=gap.from.slice(0,4),first=year+"-01-01",last=year+"-12-31";
    if(first>available) continue;
    const through=last<available ? last : available;
    const previous=groups.at(-1);
    if(previous && previous.length<5 && shiftDay(through,1)===previous.at(-1)!.first)
      previous.push({first,through});
    else groups.push([{first,through}]);
  }
  let failed=0;
  const deadline=Date.now()+35_000;
  for(const group of groups) {
    if(Date.now()>=deadline) break;
    try {
      const rows=await loadEra5Days(place,group.at(-1)!.first,group[0]!.through);
      for(const {first,through} of group) {
        const subset=rows.filter(row=>row.date>=first&&row.date<=through);
        if(subset.length===0) { failed++; continue; }
        const settled=through<shiftDay(yesterday,-10) && subset.length===Math.round((Date.parse(through)-Date.parse(first))/86_400_000)+1;
        await saveWeatherDays(place,"estimate:era5:v1",first,through,settled ? null : new Date(+now+12*60*60_000),subset);
      }
    } catch { failed+=group.length; }
  }
  return failed;
}

/** Shared normalized daily archive ingestion for the structured and SQL query paths. */
export async function fillDailyArchiveGap(
  place: DailyPlace, field: "high"|"low"|"wind"|"gust"|"snow"|"rain"|"precip"|"clear",
  from: string, until: string, yesterday: string, now: Date, estimate: boolean,
) {
  if (estimate) return indexedEra5Days(place,from,until,yesterday,now);
  if (field === "clear") return { days: [], sourceUnavailable: true };
  if (field === "high" || field === "low" || field === "wind" || field === "gust")
    return indexedStationDays(place,from,until,yesterday,
      "station:" + (field === "wind" || field === "gust" ? "wind:" : "temperature:") + field + ":v1",now,
      async (first,through) => ({days:await homeDailyTemperature(place,first,through,field)}));
  return indexedStationDays(place,from,until,yesterday,
    field === "snow" ? measuredDailySnowSeries : "station:precip:" + field + ":v1",
    now,(first,through)=>searchDailyPrecipitation(place,first,through,[field],false));
}

export async function homePastWeather(input: unknown, now = new Date()) {
  const place = parseWeeklyLocation(input, now);
  const yesterday = shiftDay(dateInZone(now, place.timezone), -1);
  const request = record(input);
  const indexedEstimate = request.historyIndex === "1" && request.observationSource === "era5" && !request.todayObserved;
  if (request.dailyAggregate !== undefined) {
    const aggregate = parseDailyAggregate(request.dailyAggregate, yesterday);
    if (!aggregate) throw new WeeklyForecastEvolutionError("Choose a supported daily statistic and completed date range.");
    const gaps = await dailyAggregateGaps(place, aggregate);
    if (!gaps) return { days: [], aggregateUnavailable: browserOfflineArchive
      ? "Browser SQL could not open. On your first browser search, go online to load the SQL engine."
      : "The daily weather index isn’t installed on this host." };
    let failed = aggregate.estimate && aggregate.rollingDays ? await fillEra5AggregateGaps(place,gaps,yesterday,now) : 0;
    // Leave capacity for other requests; very large cold ranges are completed
    // by the background backfill, not unbounded fan-out within a chat reply.
    const onDemand = aggregate.estimate && aggregate.rollingDays ? [] : gaps.slice(0,aggregate.rollingDays ? (aggregate.midpoint && !aggregate.estimate ? 62 : 31) : aggregate.rankYears ? 10 : 8);
    const concurrency = aggregate.rollingDays ? 3 : 2;
    // A sparse cold archive must not make a chat wait minutes for providers.
    const deadline = aggregate.rollingDays ? Date.now()+35_000 : Infinity;
    for (let i=0;i<onDemand.length && Date.now()<deadline;i+=concurrency) {
      const results = await Promise.allSettled(onDemand.slice(i,i+concurrency).map(async ({ field, from, until }) => {
        return fillDailyArchiveGap(place,field,from,until,yesterday,now,aggregate.estimate);
      }));
      failed += results.filter(result => result.status === "rejected" ||
        "sourceUnavailable" in result.value && result.value.sourceUnavailable).length;
    }
    const result = await runDailyAggregate(place, aggregate);
    const unfilled = gaps.length ? (await dailyAggregateGaps(place, aggregate))?.length ?? gaps.length : 0;
    return { days: [], dailyAggregate:{ ...result, unfilled, failed } };
  }
  const reportedLightning = request.reportedLightning === "1";
  const temperatureArchive = request.temperatureArchive === "high" || request.temperatureArchive === "low" ? request.temperatureArchive : null;
  const windArchive = request.windArchive === "wind" || request.windArchive === "gust" ? request.windArchive : null;
  const source = observationSource(input);
  const searchDetails = request.searchDetails === "1";
  const dailyArchive = typeof request.dailyArchive === "string" && /^(?:rain|precip|snow)(?:,(?:rain|precip|snow)){0,2}$/.test(request.dailyArchive)
    && !request.todayObserved && (source === "station" || source === "era5")
    ? [...new Set(request.dailyArchive.split(","))] as ("rain" | "precip" | "snow")[] : null;
  const snowDetails = request.snowDetails === "1" && source === "station";
  const partialToday = request.todayObserved === "1" && source === "station";
  const end = request.end ?? yesterday;
  const count = request.count === undefined ? 1 : Number(request.count);
  const dailyFind = request.dailyFind ?? request.snowFind;
  if (dailyFind === "gt" || dailyFind === "gte") {
    const field = request.dailyMetric ?? (request.snowFind ? "snow" : null);
    const from = request.from, unit = request.dailyUnit ?? request.snowUnit, raw = request.dailyAmount ?? request.snowAmount;
    const amount = typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
    const temperature = field === "high" || field === "low";
    if (typeof from !== "string" || typeof end !== "string" || !validDay(from) || !validDay(end) ||
      from < "1940-01-01" || from > end || end > yesterday || !Number.isFinite(amount) ||
      (!temperature && (amount < 0 || (field !== "snow" && field !== "rain" && field !== "precip"))) ||
      (unit !== "in" && unit !== "cm" && unit !== "mm" && unit !== "c" && unit !== "f") ||
      temperature !== (unit === "c" || unit === "f"))
      throw new WeeklyForecastEvolutionError("Choose a valid weather amount and past date range.");
    const indexedDaily = await findIndexedDays(place, from, end, field, amount, unit, dailyFind === "gte");
    return { days: [], indexedDaily, ...(request.snowFind ? { indexedSnow:indexedDaily } : {}) };
  }
  if (
    typeof end !== "string" ||
    !validDay(end) ||
    end < "1940-01-01" ||
    end > (partialToday ? shiftDay(yesterday, 1) : yesterday) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > (indexedEstimate || dailyArchive || temperatureArchive || windArchive || reportedLightning ? 366 : 8)
  )
    throw new WeeklyForecastEvolutionError(indexedEstimate || dailyArchive || temperatureArchive || windArchive || reportedLightning ? "Choose up to 366 past days from 1940 onward." : "Choose up to eight past days from 1940 onward.");
  const dates = Array.from({ length: count }, (_, i) => shiftDay(end, i + 1 - count)).filter((date) => date >= "1940-01-01");
  const start = dates[0] ?? end;
  if (reportedLightning) return homeLightningReports(place, start, end);
  if (temperatureArchive && source === "station")
    return indexedStationDays(place, start, end, yesterday, "station:temperature:" + temperatureArchive + ":v1", now,
      async (first, through) => ({ days: await homeDailyTemperature(place, first, through, temperatureArchive) }));
  if (windArchive && source === "station")
    return indexedStationDays(place, start, end, yesterday, "station:wind:" + windArchive + ":v1", now,
      async (first, through) => ({ days: await homeDailyTemperature(place, first, through, windArchive) }));
  if (dailyArchive && source === "station") {
    const storms = request.stormReports === "1" && dailyArchive.length === 1 && dailyArchive[0] === "snow";
    const partial = request.dailyArchiveAny === "1" && dailyArchive.length > 1;
    const series = storms ? snowSearchSeries : "station:precip:" + dailyArchive.sort().join(",") + (partial ? ":any:v1" : ":v1");
    return indexedStationDays(place, start, end, yesterday, series, now, (first, through) =>
      searchDailyPrecipitation(place, first, through, dailyArchive, storms, getSource, partial));
  }
  if (indexedEstimate) return indexedEra5Days(place,start,end,yesterday,now);
  if (source === "era5" && searchDetails) {
    const items = [];
    let ready = true;
    for (let year = Number(start.slice(0,4)); year <= Number(end.slice(0,4)); year++) {
      const last = year + "-12-31";
      const cached = await readWeatherDays<ReturnType<typeof days>[number]>(place, "estimate:era5:v1", year + "-01-01", end < last ? end : last);
      if (!cached) { ready = false; break; }
      items.push(...cached.filter(day => day.date >= start && day.date <= end));
    }
    if (ready) return { days: items };
  }
  const archive =
    source === "station"
      ? Promise.resolve([])
      : (async () => {
          const response = await readOpenMeteoRange(
            sourceURL("https://archive-api.open-meteo.com/v1/archive", {
              ...place,
              models: "era5",
              daily: windDayFields + (searchDetails ? ",rain_sum,snowfall_sum" : ""),
              start_date: start,
              end_date: end,
            }),
            60 * 60_000,
          );
          return days(response.daily, searchDetails);
        })();
  const canReadRecent = source === "auto" && end >= shiftDay(yesterday, -6);
  const recent = canReadRecent
    ? getSource(
        sourceURL("https://api.open-meteo.com/v1/forecast", {
          ...place,
          daily: windDayFields + (searchDetails ? ",rain_sum,showers_sum,snowfall_sum" : ""),
          past_days: Math.min(7, Math.round((Date.parse(yesterday) - Date.parse(start)) / 86_400_000) + 1),
          forecast_days: 1,
        }),
        15 * 60_000,
      ).then((response) => days(record(JSON.parse(response.body)).daily))
    : Promise.resolve([]);
  const [station, estimate, shortTerm, snowReports] = await Promise.allSettled([
    source === "era5" ? Promise.resolve(null) : homeStationObservations(place, start, end, now),
    archive,
    recent,
    snowDetails ? homeSnowMeasurements(place, start, end) : Promise.resolve([]),
  ]);
  const observations = station.status === "fulfilled" ? station.value : null;
  const points = observations?.temperatures ?? [];
  const stationWinds = observations?.winds ?? [];
  const stationPrecip = observations?.precipitation ?? [];
  const visibility = observations?.visibility ?? [];
  const usable = (day: ReturnType<typeof days>[number]) => day.high !== null || day.low !== null || day.condition !== null;
  const old = new Map(estimate.status === "fulfilled" ? estimate.value.filter(usable).map((day) => [day.date, day]) : []);
  const recentValues = new Map(shortTerm.status === "fulfilled" ? shortTerm.value.filter(usable).map((day) => [day.date, day]) : []);
  if (!points.length && !stationWinds.length && !stationPrecip.length && !visibility.length && !old.size && !recentValues.size && !(snowReports.status === "fulfilled" && snowReports.value.length)) {
    for (const response of [station, estimate, shortTerm])
      if (response.status === "rejected" && response.reason instanceof ProviderArchiveError) throw response.reason;
  }
  return {
    ...(snowDetails ? { snowRecords: snowReports.status === "fulfilled" ? snowReports.value : [] } : {}),
    days: dates.map((date) => {
      const archived = old.get(date);
      const newest = recentValues.get(date);
      const useRecent = Boolean(
        newest && (!archived || (archived.high === null && archived.low === null && (newest.high !== null || newest.low !== null))),
      );
      const model = useRecent ? newest : archived;
      const isToday = partialToday && date > yesterday;
      const hourly: ForecastHourly | undefined = observedHourly(date, place.timezone, +now, points, stationWinds, stationPrecip, visibility);
      const snowObserved = snowDetails && visibility.some(point => dateInZone(point.time, place.timezone) === date &&
        /\bsnow(?:fall|ing)?\b/i.test(point.condition ?? ""));
      const measured = hourly?.flatMap(slot => slot[0] === null ? [] : [slot[0]]) ?? [];
      const latest = isToday ? points.filter(point => point.value !== null &&
        Date.parse(point.time) <= +now && dateInZone(point.time, place.timezone) === date).at(-1) : undefined;
      if (observations && (measured.length >= 18 || (isToday && (hourly || latest)) || (searchDetails && source === "station" && hourly) || snowObserved)) {
        const weather = visibility.filter(point => point.condition && dateInZone(point.time, place.timezone) === date &&
          (!isToday || +now - Date.parse(point.time) <= 3 * 3_600_000)).at(-1);
        const speeds = hourly?.flatMap(slot => slot[3] === null ? [] : [slot[3]]) ?? [];
        return {
          date,
          high: (measured.length >= 18 || isToday && measured.length) ? Math.max(...measured) : null,
          low: (measured.length >= 18 || isToday && measured.length) ? Math.min(...measured) : null,
          ...(latest ? { temperature: latest.value, observedAt: latest.time } : {}),
          hourly,
          denseFog: detectedDenseFog(hourly),
          condition: weather?.condition ?? null,
          ...(request.daytimeConditions === "1" ? { daytimeClear: clearDaylight(place, date, visibility) } : {}),
          ...(snowObserved ? { snowObserved: true } : {}),
          currentVisibilityKm: isToday ? weather?.visibilityKm ?? undefined : undefined,
          windKmh: speeds.length >= 18 ? Math.max(...speeds) : null,
          ...(searchDetails && hourly?.length && hourly.every((slot) => slot[8] != null)
            ? { precipitationMm: hourly.reduce((sum, slot) => sum + (slot[8] ?? 0), 0) } : {}),
          source: observations.source,
          kind: "station",
        };
      }
      if (model && (model.high !== null || model.low !== null || model.condition))
        return {
          date,
          high: model.high,
          low: model.low,
          condition: model.condition,
          windKmh: model.windKmh,
          gustKmh: model.gustKmh,
          ...(searchDetails ? { precipitationMm: model.precipitationMm, rainMm: model.rainMm, snowfallCm: model.snowfallCm } : {}),
          source: useRecent ? "Open-Meteo recent estimate" : "ERA5 historical estimate",
          kind: "estimate",
        };
      return { date, high: null, low: null, condition: null, source: null, kind: "missing" };
    }),
  };
}
