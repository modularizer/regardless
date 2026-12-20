/** Read-only Daikin One LAN integration. Never expose these functions off the private, guarded UI. */
import { randomUUID } from "node:crypto";
import { Agent, request } from "node:http";
import { isIPv4 } from "node:net";
import type { Database, DatabaseClient } from "../storage/database.js";
import { appendEvent } from "../events/postgres.js";

export class ThermostatError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
type Port = 80 | 8081;
type Address = { ip: string; port: Port };
type Device = { brand: string; model: string; firmware: string };
type Reading = { temperatureC: number; humidityPct: number | null; state: string; observedAt: string };
type Thermostat = Device & { id: string; label: string; ip: string; port: Port };
type Route = "/" | "/query/info";
type Read = (address: Address, path: Route) => Promise<unknown>;
const states: Record<number, string> = {
  0: "off",
  1: "cooling",
  2: "dehumidifying",
  3: "heating",
  4: "fan",
  5: "idle",
  6: "waiting-to-cool",
  7: "waiting-to-heat",
  8: "auxiliary-heat",
};
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ThermostatError("The device did not return valid thermostat data.", 502);
  return value as Record<string, unknown>;
}
function address(value: unknown): Address & { label?: string } {
  const { ip, port = 8081, label } = row(value);
  if (typeof ip !== "string" || !isIPv4(ip)) throw new ThermostatError("Enter the thermostat’s local IPv4 address (numbers only).");
  const [a, b] = ip.split(".").map(Number);
  if (!(a === 10 || (a === 192 && b === 168) || (a === 172 && b !== undefined && b >= 16 && b <= 31)))
    throw new ThermostatError("Use a private home-network IPv4 address.");
  if (port !== 8081 && port !== 80) throw new ThermostatError("Use thermostat port 8081 or 80.");
  if (label !== undefined && (typeof label !== "string" || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)))
    throw new ThermostatError("Use a label of up to 80 characters.");
  return { ip, port, ...(typeof label === "string" && label.trim() ? { label: label.trim() } : {}) };
}
const cap = 24 * 1024;
const direct = new Agent({ keepAlive: false, maxSockets: 4 });
function readHttp({ ip, port }: Address, path: Route): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const error = () =>
      new ThermostatError(
        "Couldn’t read the thermostat. Check the IP, port, and Local API setting, and make sure this server is on your home network.",
        502,
      );
    const req = request(
      {
        agent: direct,
        host: ip,
        port,
        path,
        method: "GET",
        signal: AbortSignal.timeout(3500),
        headers: { Accept: "application/json", "Accept-Encoding": "identity" },
      },
      (res) => {
        if (
          res.statusCode !== 200 ||
          Number(res.headers["content-length"]) > cap ||
          (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity") ||
          res.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json"
        ) {
          reject(error());
          res.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > cap) {
            reject(error());
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on("error", () => reject(error()));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(error());
          }
        });
      },
    );
    req.on("error", () => reject(error()));
    req.end();
  });
}
function device(input: unknown): Device {
  const { api_ver, brand, model, firmware } = row(input);
  if (
    api_ver !== 1 ||
    (brand !== "daikin" && brand !== "amana") ||
    typeof model !== "string" ||
    !/^[a-zA-Z0-9 .+_-]{1,40}$/.test(model) ||
    (brand === "daikin" && model !== "oneplus" && model !== "onetouch") ||
    typeof firmware !== "string" ||
    !/^[a-zA-Z0-9 .+_-]{1,40}$/.test(firmware)
  ) {
    throw new ThermostatError("This device didn’t identify itself as a supported Daikin or Amana Local API v1 thermostat.", 422);
  }
  return { brand, model, firmware };
}
function reading(input: unknown): Reading {
  const { spaceTemp, spaceHum, state } = row(input);
  if (typeof spaceTemp !== "number" || !Number.isFinite(spaceTemp) || spaceTemp < -60 || spaceTemp > 90)
    throw new ThermostatError("The thermostat didn’t report a valid indoor temperature.", 502);
  return {
    temperatureC: spaceTemp,
    humidityPct: typeof spaceHum === "number" && spaceHum >= 0 && spaceHum <= 100 ? spaceHum : null,
    state: typeof state === "number" ? (states[state] ?? "unknown") : "unknown",
    observedAt: new Date().toISOString(),
  };
}
export async function testThermostat(input: unknown, read: Read = readHttp) {
  const target = address(input);
  const info = device(await read(target, "/"));
  return { ...info, reading: reading(await read(target, "/query/info")) };
}
function validateId(id: unknown): string {
  if (typeof id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
    throw new ThermostatError("Choose a saved thermostat.");
  return id;
}
async function appendReading(tx: DatabaseClient, id: string, reading: Reading) {
  const readingId = randomUUID();
  await tx.query(
    "INSERT INTO local_thermostat_readings (id,thermostat_id,observed_at,temperature_c,humidity_pct,state) VALUES ($1,$2,$3,$4,$5,$6)",
    [readingId, id, reading.observedAt, reading.temperatureC, reading.humidityPct, reading.state],
  );
  await appendEvent(tx, {
    id: randomUUID(),
    type: "thermostat.reading",
    version: 1,
    aggregateId: readingId,
    aggregateSequence: 1,
    scope: { ownerId: "self-hosted" },
    correlationId: id,
    occurredAt: reading.observedAt,
    recordedAt: reading.observedAt,
    payload: { thermostatId: id, readingId },
  });
}
export async function saveThermostat(db: Database, input: unknown, read: Read = readHttp) {
  const target = address(input);
  const info = await testThermostat(target, read);
  return db.transaction(async (tx) => {
    const label = target.label ?? (info.brand === "daikin" ? "Daikin thermostat" : "Amana thermostat");
    const result = await tx.query<{ id: string }>(
      `INSERT INTO local_thermostats (id,ip,port,label,brand,model,firmware) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (ip,port) DO UPDATE SET label=EXCLUDED.label, brand=EXCLUDED.brand, model=EXCLUDED.model,firmware=EXCLUDED.firmware
      RETURNING id`,
      [randomUUID(), target.ip, target.port, label, info.brand, info.model, info.firmware],
    );
    const entry = result.rows[0];
    if (!entry) throw new Error("Could not save thermostat");
    await appendReading(tx, entry.id, info.reading);
    return { id: entry.id, label, ...info };
  });
}
export async function readThermostat(db: Database, input: unknown, read: Read = readHttp) {
  const id = validateId(input);
  const saved = (
    await db.pool.query<Thermostat>("SELECT id,host(ip) ip,port,label,brand,model,firmware FROM local_thermostats WHERE id=$1", [id])
  ).rows[0];
  if (!saved) throw new ThermostatError("Thermostat not found.", 404);
  const info = await testThermostat(saved, read);
  if (info.brand !== saved.brand || info.model !== saved.model)
    throw new ThermostatError("A different thermostat is at this address. Set it up again before recording.", 409);
  await db.transaction(async (tx) => appendReading(tx, id, info.reading));
  return { id, label: saved.label, ...info };
}
type ReadingRow = { temperature_c: number; humidity_pct: number | null; state: string; observed_at: Date };
function mappedReading(row: ReadingRow): Reading {
  return { temperatureC: row.temperature_c, humidityPct: row.humidity_pct, state: row.state, observedAt: row.observed_at.toISOString() };
}
export async function listThermostats(db: Database) {
  const result = await db.pool.query<
    Omit<Thermostat, "ip" | "port"> & Partial<ReadingRow>
  >(`SELECT t.id,t.label,t.model,t.brand,t.firmware,r.observed_at,r.temperature_c,r.humidity_pct,r.state
    FROM local_thermostats t LEFT JOIN LATERAL (SELECT * FROM local_thermostat_readings WHERE thermostat_id=t.id ORDER BY observed_at DESC LIMIT 1) r ON true
    ORDER BY t.label,t.id LIMIT 50`);
  return result.rows.map(({ id, label, model, brand, firmware, observed_at, temperature_c, humidity_pct, state }) => ({
    id,
    label,
    model,
    brand,
    firmware,
    reading:
      observed_at && temperature_c !== undefined && state
        ? mappedReading({ observed_at, temperature_c, humidity_pct: humidity_pct ?? null, state })
        : null,
  }));
}
export async function thermostatHistory(db: Database, input: unknown) {
  const id = validateId(input);
  const result = await db.pool.query<ReadingRow>(
    `SELECT observed_at,temperature_c,humidity_pct,state FROM local_thermostat_readings
    WHERE thermostat_id=$1 ORDER BY observed_at DESC,id DESC LIMIT 100`,
    [id],
  );
  return result.rows.map(mappedReading);
}
