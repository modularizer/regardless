/** Shared on-demand forecast/observation views. Storage supplies replay, not domain logic. */
import { dateInZone } from "../weather/model.js";
import { alertPoints, captureAlerts, type ArchiveAlert } from "./alerts.js";
import { captureEarthquakes, earthquakePoints } from "./earthquakes.js";
import { captureFog, fogPoints } from "./fog.js";
import { captureHail, captureTornado, hailPoints, tornadoPoints } from "./hail.js";
import { captureLightning, lightningPoints } from "./lightning.js";
import { airPoints, captureAir, captureFires, fireReports, validateEnvironment,
  type EnvironmentQuery, type EnvironmentalCapture, type EnvironmentSource } from "./providers.js";
import { captureRiver, riverPoints } from "./river.js";
import { captureSnow, snowPoints } from "./snow.js";
import type { localStormDay } from "./storm-records.js";

export type EnvironmentReplay = (query: EnvironmentQuery, source: EnvironmentSource) => Promise<EnvironmentalCapture | null>;
type LocalStorms = Awaited<ReturnType<typeof localStormDay>>;
const emptyAlerts = async (): Promise<ArchiveAlert[]> => [];
const emptyStorms = async (): Promise<LocalStorms> => [];

function unavailable(results: ReadonlyArray<PromiseSettledResult<unknown>>, labels: readonly string[]) {
  return results.flatMap((result, index) => result.status === "rejected" && labels[index] ? [labels[index]] : []);
}
function value<T>(result: PromiseSettledResult<T>) { return result.status === "fulfilled" ? result.value : null; }
const live = {
  "cams-air-quality": captureAir, "nasa-eonet-fires": captureFires,
  "snow-cover-depth": captureSnow, "usgs-river-stage": captureRiver, "station-fog": captureFog,
  "noaa-hail-reports": captureHail, "spc-tornado-reports": captureTornado,
  "noaa-lightning-reports": captureLightning, "weather-alerts": captureAlerts,
  "usgs-earthquakes": captureEarthquakes,
} satisfies Record<EnvironmentSource, (q: EnvironmentQuery) => Promise<EnvironmentalCapture | null>>;
const direct: EnvironmentReplay = (query, source) => live[source](query);
const isFuture = (query: EnvironmentQuery) => query.date > dateInZone(new Date(), query.timezone);
const readPast = (q: EnvironmentQuery, future: boolean, read: EnvironmentReplay, source: EnvironmentSource) =>
  future ? Promise.resolve(null) : read(q, source);

export async function environmentView(input: EnvironmentQuery, replay?: EnvironmentReplay) {
  const q = validateEnvironment(input), future = isFuture(q), read = replay ?? direct;
  const [air, fire] = await Promise.allSettled([read(q, "cams-air-quality"), readPast(q, future, read, "nasa-eonet-fires")]);
  const a = value(air), f = value(fire);
  return { date: q.date, recorded: !!replay, future,
    air: a ? { capturedAt: a.retrievedAt, points: airPoints(a.body, q) } : null,
    fires: f ? { capturedAt: f.retrievedAt, reports: fireReports(f.body, q) } : null };
}

export async function surfaceView(input: EnvironmentQuery, replay?: EnvironmentReplay) {
  const q = validateEnvironment(input), future = isFuture(q), read = replay ?? direct;
  const results = await Promise.allSettled([
    read(q, "snow-cover-depth"), readPast(q, future, read, "usgs-river-stage"), readPast(q, future, read, "station-fog"),
  ]);
  const [s, r, f] = results.map(value);
  return { date: q.date, recorded: !!replay, future,
    snow: s ? { capturedAt: s.retrievedAt, points: snowPoints(s.body, q) } : null,
    river: r ? { capturedAt: r.retrievedAt, ...riverPoints(r.body, q) } : null,
    fog: f ? { capturedAt: f.retrievedAt, ...fogPoints(f.body, q) } : null,
    errors: unavailable(results, ["Snow data unavailable.", "River-gauge data unavailable.", "Station visibility unavailable."]) };
}

export async function stormView(input: EnvironmentQuery, replay?: EnvironmentReplay, localRead: (q: EnvironmentQuery) => Promise<LocalStorms> = emptyStorms) {
  const q = validateEnvironment(input), future = isFuture(q), read = replay ?? direct;
  const results = await Promise.allSettled([
    readPast(q, future, read, "noaa-hail-reports"), readPast(q, future, read, "spc-tornado-reports"),
    readPast(q, future, read, "noaa-lightning-reports"), localRead(q),
  ] as const);
  const [hail, tornado, lightning, local] = results;
  const h = value(hail), t = value(tornado), l = value(lightning);
  return { date: q.date, recorded: !!replay, future,
    hail: h ? { capturedAt: h.retrievedAt, ...hailPoints(h.body, q) } : null,
    tornado: t ? { capturedAt: t.retrievedAt, ...tornadoPoints(t.body, q) } : null,
    lightning: l ? { capturedAt: l.retrievedAt, ...lightningPoints(l.body, q) } : null,
    local: value(local) ?? [],
    errors: unavailable(results, ["Hail reports unavailable.", "Tornado reports unavailable.", "Lightning reports unavailable.", "Imported reports unavailable."]) };
}

export async function alertView(input: EnvironmentQuery, replay?: EnvironmentReplay, localRead: (q: EnvironmentQuery) => Promise<ArchiveAlert[]> = emptyAlerts) {
  const q = validateEnvironment(input), read = replay ?? direct;
  const results = await Promise.allSettled([readPast(q, isFuture(q), read, "weather-alerts"), localRead(q)] as const);
  const saved = value(results[0]), alerts = saved ? alertPoints(saved.body, q).alerts : [];
  return { date: q.date, recorded: !!replay, ...(saved ? { capturedAt: saved.retrievedAt } : {}),
    alerts: [...alerts, ...value(results[1]) ?? []].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)),
    errors: unavailable(results, ["Weather-warning archive unavailable.", "Imported notices unavailable."]) };
}

export async function quakeView(input: EnvironmentQuery, replay?: EnvironmentReplay) {
  const q = validateEnvironment(input);
  if (isFuture(q)) return { future: true, points: [], recorded: !!replay, source: null };
  const capture = await (replay ?? direct)(q, "usgs-earthquakes");
  if (!capture) return { future: false, points: [], recorded: !!replay, source: null };
  return { future: false, recorded: !!replay, capturedAt: capture.retrievedAt, ...earthquakePoints(capture.body, q) };
}
