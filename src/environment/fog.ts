/** Airport visibility and explicitly observed fog, not model or webcam estimates. */
import { dateInZone, record, validDay } from "../weather/model.js";
import { homeStationObservations } from "../answer-tools/home-station-observations.js";
import { fogCode, stationCondition, type FogPoint } from "../weather/station-metar.js";
export type { FogPoint } from "../weather/station-metar.js";
import type { EnvironmentQuery } from "./providers.js";

interface FogSeries {
  station: string;
  points: FogPoint[];
}
const legacyStation = "KRDM";
const knownWeather = /^[+-]?[A-Z]{2,8}$/;

/** Replay the legacy station CSV format; live lookups never use a fixed station. */
export function parseFogStation(body: string): FogSeries {
  const [header, ...rows] = body.trim().split(/\r?\n/);
  if (header !== "station,valid,vsby,wxcodes,metar") throw new Error("Unexpected visibility station data");
  const points = new Map<string, FogPoint>();
  for (const row of rows) {
    // METAR is the final column; keep any commas inside its text.
    const fields = /^RDM,(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}),([^,]*),([^,]*),(.*)$/.exec(row);
    if (!fields || !validDay(fields[1]!)) continue;
    const epoch = Date.parse(`${fields[1]}T${fields[2]}:00Z`);
    if (!Number.isFinite(epoch) || fields[2]! >= "24:00") continue;
    const time = new Date(epoch).toISOString();
    const visibilityMiles = /^\d+(?:\.\d+)?$/.test(fields[3]!) ? Number(fields[3]) : NaN;
    const visibilityKm = Number.isFinite(visibilityMiles) ? visibilityMiles * 1.609344 : null;
    const rawCodes = fields[4]!
      .trim()
      .split(/\s+/)
      .filter((token) => token !== "NIL" && knownWeather.test(token));
    const report = fields[5]!.replace(/^"/, "").split(/\s+RMK\b/i)[0] ?? "";
    const hasMetar = /^(?:(?:METAR|SPECI)\s+)?KRDM\s+\d{6}Z\s+(?!NIL\b)/.test(report);
    const reportFog = hasMetar ? report.split(/\s+/).filter((token) => fogCode.test(token) || token === "VCFG") : [];
    const codes = [...new Set([...rawCodes, ...reportFog])];
    const fog = codes.some((token) => fogCode.test(token)) ? true : codes.length > 0 || (hasMetar && visibilityKm !== null) ? false : null;
    const condition = stationCondition(rawCodes, hasMetar ? report : "");
    if (visibilityKm === null && fog === null && !condition) continue;
    const point = { time, visibilityKm, fog, code: codes.join(" "), ...(condition ? { condition } : {}) };
    const previous = points.get(time);
    if (
      !previous ||
      (previous.fog !== true && point.fog === true) ||
      (previous.fog !== true && previous.visibilityKm === null && point.visibilityKm !== null)
    ) {
      points.set(time, point);
    }
  }
  return { station: legacyStation, points: [...points.values()].sort((a, b) => a.time.localeCompare(b.time)) };
}

export function fogPoints(body: string, q: EnvironmentQuery): FogSeries {
  const archive = record(JSON.parse(body));
  if (typeof archive.station !== "string" || !/^[A-Z0-9]{3,12}$/.test(archive.station) || !Array.isArray(archive.points))
    throw new Error("Unexpected visibility archive");
  const points = (archive.points as FogPoint[]).filter(
    (point) =>
      point && typeof point.time === "string" && Number.isFinite(Date.parse(point.time)) && dateInZone(point.time, q.timezone) === q.date,
  );
  return { station: archive.station, points };
}
export async function captureFogRange(q: EnvironmentQuery, start = q.date, now = new Date(), read = homeStationObservations) {
  if (!validDay(start) || !validDay(q.date) || start > q.date || q.date > dateInZone(now, q.timezone)) return null;
  const found = await read(q, start, q.date, now, { visibilityOnly: true });
  if (!found) return null;
  const points = found.visibility.filter((point) => {
    const date = dateInZone(point.time, q.timezone);
    return date >= start && date <= q.date && (point.visibilityKm !== null || point.fog !== null);
  });
  if (!points.length) return null;
  return { station: found.station.id, points, retrievedAt: found.retrievedAt, first: start, last: q.date };
}
export async function captureFog(q: EnvironmentQuery, _horizon?: number) {
  const result = await captureFogRange(q);
  if (!result) return null;
  const { station, points, ...meta } = result;
  return { id: "station-fog" as const, body: JSON.stringify({ station, points }), ...meta };
}
