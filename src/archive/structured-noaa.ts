/** Extract archived NOAA facts without inferring a missing observation or issue timestamp. */
export type NoaaFact = {
  kind: "observed" | "forecast" | "estimate";
  subject: string;
  metric: string;
  value: number | string | boolean;
  unit: string | null;
  validTime: string;
  timezone: string | null;
  issuedAt: string | null;
  model: string | null;
  leadDays: number | null;
  grain: "hourly" | "daily" | "instant";
};
type ObjectRecord = Record<string, unknown>;
const obj = (value: unknown): ObjectRecord =>
  value && typeof value === "object" && !Array.isArray(value) ? value as ObjectRecord : {};

function day(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value ? value : null;
}
function instant(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[-+]\d\d:\d\d)$/.test(value)
    && day(value.slice(0,10)) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}
function primitive(value: unknown): NoaaFact["value"] | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string" && value.trim() && value.length <= 4096) return value;
  return null;
}
const base = { timezone:null, model:null, leadDays:null };
function nceiUnit(field: string, units: string | null) {
  if (units !== "standard" && units !== "metric") return field + ":provider";
  const standard = units === "standard";
  if (["TMAX","TMIN","TAVG","TOBS"].includes(field)) return standard ? "°F" : "°C";
  if (["PRCP","SNOW","SNWD"].includes(field)) return standard ? "in" : "mm";
  if (/^WSF[125GIM]$/.test(field) || field === "AWND") return standard ? "mph" : "m/s";
  if (/^WDF[125GIM]$/.test(field)) return "degree";
  return field + ":" + units;
}
function ncei(url: URL, payload: unknown): NoaaFact[] {
  if (!Array.isArray(payload)) throw new Error("Expected station daily summaries array");
  const facts: NoaaFact[] = [];
  const units = url.searchParams.get("units");
  for (const raw of payload) {
    const row = obj(raw), validTime = day(row.DATE);
    if (!validTime || typeof row.STATION !== "string" || !/^[A-Z0-9]{6,16}$/.test(row.STATION)) continue;
    const requested = url.searchParams.get("stations");
    if (requested && !requested.split(",").includes(row.STATION)) continue;
    for (const [metric, original] of Object.entries(row)) {
      // Provider element codes, not station/report metadata or quality flags.
      if (!/^[A-Z][A-Z0-9]{2,3}$/.test(metric) || metric === "DATE" || metric === "NAME") continue;
      const attributes = row[metric + "_ATTRIBUTES"];
      const [,quality] = typeof attributes === "string" ? attributes.split(",") : [];
      if (quality?.trim()) continue;
      const value = primitive(typeof original === "string" && /^[+-]?\d+(?:\.\d+)?$/.test(original.trim()) ? Number(original) : original);
      if (value === null) continue;
      facts.push({ ...base, kind:"observed", subject:row.STATION, metric, value,
        unit:nceiUnit(metric,units), validTime, issuedAt:null, grain:"daily" });
    }
  }
  return facts;
}
const observationMetadata = new Set(["@id","@type","station","timestamp","icon"]);
function nwsStation(url: URL, station: string, payload: unknown): NoaaFact[] {
  const root = obj(payload);
  if (!Array.isArray(root.features)) throw new Error("Expected station feature collection");
  const facts: NoaaFact[] = [];
  for (const row of root.features) {
    const p = obj(obj(row).properties), validTime = instant(p.timestamp);
    if (!validTime || (typeof p.station === "string" && p.station !== url.origin + "/stations/" + station)) continue;
    for (const [metric, raw] of Object.entries(p)) {
      if (observationMetadata.has(metric) || !/^[a-z][a-z0-9_]{0,63}$/i.test(metric)) continue;
      const scalar = obj(raw);
      if (typeof scalar.qualityControl === "string" && /^(?:X|Z|B)$/.test(scalar.qualityControl)) continue;
      const value = primitive(Object.hasOwn(scalar,"value") ? scalar.value : raw);
      if (value === null) continue;
      facts.push({ ...base, kind:"observed", subject:station, metric, value, validTime, issuedAt:null, grain:"instant",
        unit:typeof scalar.unitCode === "string" && scalar.unitCode.length <= 96 ? scalar.unitCode : null });
    }
  }
  return facts;
}
function nwsForecast(grid: string, payload: unknown): NoaaFact[] {
  const properties = obj(obj(payload).properties);
  if (!Array.isArray(properties.periods)) throw new Error("Expected Weather.gov hourly forecast periods");
  const issuedAt = instant(properties.updateTime);
  const facts: NoaaFact[] = [];
  const metadata = new Set(["number","name","startTime","endTime","icon","temperatureUnit"]);
  for (const row of properties.periods) {
    const p = obj(row), validTime = instant(p.startTime);
    // A bulletin can be updated during an hour that is already in progress.
    if (!validTime) continue;
    for (const [metric, raw] of Object.entries(p)) {
      if (metadata.has(metric) || !/^[a-z][a-z0-9_]{0,63}$/i.test(metric)) continue;
      const scalar = obj(raw);
      const value = primitive(Object.hasOwn(scalar,"value") ? scalar.value : raw);
      if (value === null) continue;
      const unit = metric === "temperature" ? p.temperatureUnit : scalar.unitCode;
      facts.push({ ...base, kind:"forecast", subject:grid, metric, value, validTime, issuedAt, grain:"hourly",
        unit:typeof unit === "string" && unit.length <= 96 ? unit : null });
    }
  }
  return facts;
}
export function extractNoaa(url: URL, payload: unknown): NoaaFact[] | null {
  if (url.origin === "https://www.ncei.noaa.gov" && url.pathname === "/access/services/data/v1" &&
      url.searchParams.get("dataset") === "daily-summaries") return ncei(url,payload);
  if (url.origin !== "https://api.weather.gov") return null;
  const station = /^\/stations\/([A-Z0-9]{3,12})\/observations\/?$/.exec(url.pathname)?.[1];
  if (station) return nwsStation(url,station,payload);
  const grid = /^\/gridpoints\/([A-Z]{3}\/\d+,\d+)\/forecast\/hourly\/?$/.exec(url.pathname)?.[1];
  return grid ? nwsForecast(grid,payload) : null;
}

