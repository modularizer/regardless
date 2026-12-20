/** Explicit LAN-only Home Assistant numeric sensor readings; no device controls. */
import { randomUUID } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";

const owner = "self-hosted",
  maxBytes = 64 * 1024,
  deadline = 5000;
const entityPattern = /^sensor\.[a-z0-9_]{1,121}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export class HomeAssistantError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
interface Config {
  ip: string;
  port: number;
  protocol: "http" | "https";
  entityId: string;
  label?: string;
}
interface Reading {
  value: number;
  unit: string | null;
  deviceClass: string | null;
  observedAt: string;
  recordedAt: string;
}
interface Source {
  id: string;
  ip: string;
  port: number;
  protocol: Config["protocol"];
  entity_id: string;
  label: string;
}
interface ReadingRow {
  observed_at: Date;
  recorded_at: Date;
  value: number;
  unit: string | null;
  device_class: string | null;
}

function object(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
}
/** Require a literal trusted-LAN destination; never resolve or follow third-party hostnames. */
export function parseHomeAssistantConfig(input: unknown): Config {
  const p = object(input),
    { ip, entityId } = p,
    protocol = p.protocol ?? "http",
    port = p.port ?? 8123;
  if (Object.keys(p).some((key) => !["ip", "port", "protocol", "entityId", "label"].includes(key)))
    throw new HomeAssistantError("Unknown connection fields.");
  if (typeof ip !== "string" || isIP(ip) !== 4) throw new HomeAssistantError("Enter Home Assistant’s private IPv4 address, not a URL.");
  const parts = ip.split(".").map(Number),
    a = parts[0],
    b = parts[1] ?? 0;
  if (a !== 10 && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168))
    throw new HomeAssistantError("Only private home-network IPv4 addresses are supported.");
  if (protocol !== "http" && protocol !== "https") throw new HomeAssistantError("Select HTTP or HTTPS.");
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) throw new HomeAssistantError("Enter a valid port.");
  if (typeof entityId !== "string" || !entityPattern.test(entityId))
    throw new HomeAssistantError("Enter one Home Assistant entity ID, such as sensor.living_room_temperature.");
  if (p.label !== undefined && (typeof p.label !== "string" || p.label.length > 120 || /[\x00-\x1f\x7f]/.test(p.label)))
    throw new HomeAssistantError("Enter a sensor label of up to 120 characters.");
  const label = typeof p.label === "string" ? p.label.trim() : "";
  return { ip, port, protocol, entityId, ...(label ? { label } : {}) };
}
function cleanText(x: unknown, max: number): string | null {
  return typeof x === "string" && x.trim() && !/[\x00-\x1f\x7f]/.test(x) && x.length <= max ? x.trim() : null;
}
function sourceInstant(x: unknown) {
  if (typeof x !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(x)) return null;
  const at = Date.parse(x);
  return Number.isFinite(at) ? new Date(at) : null;
}
/** Use HA's report time, not fetch time; don't fabricate zeros or observation times. */
export function readHomeAssistantState(input: unknown, entityId: string, now = new Date()) {
  const p = object(input),
    a = object(p.attributes),
    state = p.state;
  if (p.entity_id !== entityId) throw new HomeAssistantError("Home Assistant returned a different entity.", 502);
  if (typeof state !== "string" || !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(state.trim()))
    throw new HomeAssistantError("This sensor is unavailable or does not report a numeric state.", 422);
  const value = Number(state);
  if (!Number.isFinite(value) || Math.abs(value) > 1e20) throw new HomeAssistantError("This sensor returned an invalid measurement.", 422);
  const observed = sourceInstant(p.last_reported) ?? sourceInstant(p.last_updated) ?? sourceInstant(p.last_changed);
  if (!observed || +observed > +now + 120000)
    throw new HomeAssistantError("The sensor did not provide a usable report time. Check Home Assistant’s clock.", 422);
  const label = cleanText(a.friendly_name, 120) ?? entityId;
  const reading: Reading = {
    value,
    unit: cleanText(a.unit_of_measurement, 40),
    deviceClass: cleanText(a.device_class, 60),
    observedAt: observed.toISOString(),
    recordedAt: now.toISOString(),
  };
  return { label, reading };
}
type Requester = (options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) => http.ClientRequest;
/** Fixed single-entity GET. The standard TLS verifier remains enabled; no forwarding or global HTTP proxy. */
export function fetchHomeAssistantState(
  config: Config,
  token: string,
  requesters: Readonly<Record<Config["protocol"], Requester>> = { http: http.request, https: https.request },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const select = requesters[config.protocol],
      fail = (message: string, status = 502) => reject(new HomeAssistantError(message, status));
    const req = select(
      {
        hostname: config.ip,
        port: config.port,
        path: "/api/states/" + config.entityId,
        method: "GET",
        agent: false,
        signal: AbortSignal.timeout(deadline),
        headers: { Authorization: "Bearer " + token, Accept: "application/json", "Accept-Encoding": "identity" },
      },
      (res) => {
        res.on("error", () => fail("Home Assistant’s response ended unexpectedly."));
        const code = res.statusCode ?? 0;
        if (code !== 200) {
          if (code === 401 || code === 403) fail("Home Assistant denied access. Check the server-side token and entity permissions.", 422);
          else if (code === 404) fail("Home Assistant couldn’t find that sensor entity.", 404);
          else if (code >= 300 && code < 400) fail("Home Assistant redirected the request. Enter its direct LAN address and port.", 422);
          else fail("Home Assistant did not return a sensor reading.");
          res.destroy();
          return;
        }
        const mime = res.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        if (
          mime !== "application/json" ||
          (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity") ||
          Number(res.headers["content-length"]) > maxBytes
        ) {
          fail("Home Assistant did not return a usable JSON reading.");
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            fail("Home Assistant’s response exceeded the size limit.");
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            fail("Home Assistant returned invalid JSON.");
          }
        });
      },
    );
    req.on("error", () =>
      fail(
        "Couldn’t reach Home Assistant over the selected LAN connection. Verify its address, port, and trusted certificate when using HTTPS.",
      ),
    );
    req.end();
  });
}
function secret(config: Config) {
  const origin = process.env.REGARDLESS_HA_ORIGIN?.trim();
  if (!origin) throw new HomeAssistantError("Set REGARDLESS_HA_ORIGIN on the Regardless server, then restart it.", 503);
  const match = /^(https?):\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(origin);
  if (!match) throw new HomeAssistantError("Set REGARDLESS_HA_ORIGIN to a private LAN origin with an explicit port.", 503);
  let approved: Config;
  try {
    approved = parseHomeAssistantConfig({ protocol: match[1], ip: match[2], port: Number(match[3]), entityId: config.entityId });
  } catch {
    throw new HomeAssistantError("Set REGARDLESS_HA_ORIGIN to a private LAN origin with a valid port.", 503);
  }
  if (approved.ip !== config.ip || approved.port !== config.port || approved.protocol !== config.protocol) {
    throw new HomeAssistantError("That connection does not match the Home Assistant origin approved on this server.", 403);
  }
  const t = process.env.REGARDLESS_HA_TOKEN?.trim();
  if (!t || t.length > 8192 || /[\x00-\x20\x7f]/.test(t))
    throw new HomeAssistantError("Set REGARDLESS_HA_TOKEN on the Regardless server, then restart it.", 503);
  return t;
}
/** Preview only; does not change any HA entity or store a reading. */
export async function testHomeAssistant(input: unknown, load = fetchHomeAssistantState) {
  const config = parseHomeAssistantConfig(input);
  const { label, reading } = readHomeAssistantState(await load(config, secret(config)), config.entityId);
  return { entityId: config.entityId, label: config.label ?? label, reading };
}
function validId(id: unknown): string {
  if (typeof id !== "string" || !uuid.test(id)) throw new HomeAssistantError("Invalid Home Assistant source ID.");
  return id;
}
function result(row: ReadingRow): Reading {
  return {
    value: row.value,
    unit: row.unit,
    deviceClass: row.device_class,
    observedAt: row.observed_at.toISOString(),
    recordedAt: row.recorded_at.toISOString(),
  };
}
async function appendReading(client: DatabaseClient, sourceId: string, reading: Reading) {
  // NULL-safe deduplication under this source's transaction lock. Distinct corrected values remain.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["home-assistant:" + sourceId]);
  const params = [sourceId, reading.observedAt, reading.value, reading.unit, reading.deviceClass];
  const prior = await client.query<ReadingRow>(
    `SELECT * FROM home_assistant_readings WHERE source_id=$1 AND observed_at=$2 AND value=$3
    AND unit IS NOT DISTINCT FROM $4 AND device_class IS NOT DISTINCT FROM $5 LIMIT 1`,
    params,
  );
  if (prior.rows[0]) return result(prior.rows[0]);
  const id = randomUUID();
  await client.query(
    `INSERT INTO home_assistant_readings(source_id,observed_at,value,unit,device_class,id,recorded_at)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [...params, id, reading.recordedAt],
  );
  await appendEvent(client, {
    id: randomUUID(),
    type: "homeAssistant.sampleRecorded",
    version: 1,
    aggregateId: id,
    aggregateSequence: 1,
    scope: { ownerId: owner },
    correlationId: id,
    occurredAt: reading.observedAt,
    recordedAt: reading.recordedAt,
    payload: { sourceId, readingId: id },
  });
  return reading;
}
/** Verify an explicitly requested source before creating it and recording its first sample. */
export async function saveHomeAssistant(db: Database, input: unknown, load = fetchHomeAssistantState) {
  const config = parseHomeAssistantConfig(input);
  const preview = await testHomeAssistant(input, load);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":home-assistant-source"]);
    const r = await client.query<{ id: string }>(
      `INSERT INTO home_assistant_sources(id,owner_id,ip,port,protocol,entity_id,label)
      SELECT $1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM home_assistant_sources WHERE owner_id=$2)<32
      ON CONFLICT(owner_id,ip,port,protocol,entity_id) DO UPDATE SET label=excluded.label RETURNING id`,
      [randomUUID(), owner, config.ip, config.port, config.protocol, config.entityId, preview.label],
    );
    const id = r.rows[0]?.id;
    if (!id) throw new HomeAssistantError("This archive already has 32 Home Assistant sensor sources.", 409);
    return { id, ...preview, reading: await appendReading(client, id, preview.reading) };
  });
}
async function getSource(db: Database, id: unknown) {
  const r = await db.pool.query<Source>(
    `SELECT id,host(ip) AS ip,port,protocol,entity_id,label FROM home_assistant_sources WHERE id=$1 AND owner_id=$2`,
    [validId(id), owner],
  );
  if (!r.rows[0]) throw new HomeAssistantError("Home Assistant source not found.", 404);
  return r.rows[0];
}
/** Fetch and record one selected saved sensor. No upstream polling is started. */
export async function readHomeAssistant(db: Database, id: unknown, load = fetchHomeAssistantState) {
  const s = await getSource(db, id);
  const preview = await testHomeAssistant({ ip: s.ip, port: s.port, protocol: s.protocol, entityId: s.entity_id, label: s.label }, load);
  return { id: s.id, ...preview, reading: await db.transaction((client) => appendReading(client, s.id, preview.reading)) };
}
export async function listHomeAssistant(db: Database) {
  const r = await db.pool.query<ReadingRow & { id: string; label: string; entity_id: string }>(
    `SELECT s.id,s.label,s.entity_id,r.observed_at,r.recorded_at,r.value,r.unit,r.device_class
    FROM home_assistant_sources s LEFT JOIN LATERAL (SELECT * FROM home_assistant_readings r WHERE r.source_id=s.id
      ORDER BY r.observed_at DESC,r.recorded_at DESC LIMIT 1) r ON true
    WHERE s.owner_id=$1 ORDER BY s.label,s.id LIMIT 32`,
    [owner],
  );
  return r.rows.map((row) => ({ id: row.id, label: row.label, entityId: row.entity_id, reading: row.observed_at ? result(row) : null }));
}
export async function homeAssistantHistory(db: Database, id: unknown) {
  const s = await getSource(db, id);
  const r = await db.pool.query<ReadingRow>(
    `SELECT * FROM home_assistant_readings WHERE source_id=$1
    ORDER BY observed_at DESC,recorded_at DESC LIMIT 100`,
    [s.id],
  );
  return { id: s.id, label: s.label, entityId: s.entity_id, readings: r.rows.map(result) };
}
