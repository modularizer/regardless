/** Authorized CAP/evacuation notice records with exact issuing times and supplied regions. */
import { createHash, randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { items, numberOrNull, record, validDay } from "../weather/model.js";
import { validateEnvironment } from "./providers.js";
import type { EnvironmentQuery } from "./providers.js";

type Coordinate = [number, number];
type Boundary = { type: "Polygon"; coordinates: Coordinate[][] } | { type: "MultiPolygon"; coordinates: Coordinate[][][] };
type Box = [number, number, number, number];
export interface Notice {
  issuerId: string;
  title: string;
  source: string;
  kind: "weather" | "evacuation";
  issuedAt: string;
  effectiveAt: string | null;
  expiresAt: string | null;
  areas: string[];
  geometry: Boundary | null;
  matchBbox: Box | null;
}
const owner = "self-hosted";
function at(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !validDay(value.slice(0, 10)))
    return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
function coordinates(raw: unknown): Coordinate {
  const xs = items(raw),
    x = numberOrNull(xs[0]),
    y = numberOrNull(xs[1]);
  if (xs.length !== 2 || x === null || y === null || Math.abs(x) > 180 || Math.abs(y) > 90) throw new Error("Invalid polygon coordinate");
  return [x, y];
}
export function parseBoundary(raw: unknown): Boundary | null {
  if (raw == null) return null;
  const input = record(raw);
  if (input.type !== "Polygon" && input.type !== "MultiPolygon") throw new Error("Use GeoJSON Polygon or MultiPolygon");
  let count = 0;
  const group = (rawGroup: unknown): Coordinate[][] => {
    const rings = items(rawGroup).map((rawRing) => {
      const vertices = items(rawRing);
      count += vertices.length;
      if (vertices.length < 4 || count > 6000) throw new Error("Invalid or excessively large warning polygon");
      const ring = vertices.map(coordinates),
        first = ring[0],
        last = ring.at(-1);
      if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) throw new Error("Polygon rings must close");
      return ring;
    });
    if (!rings.length) throw new Error("Polygon needs a boundary");
    return rings;
  };
  if (input.type === "Polygon") return { type: "Polygon", coordinates: group(input.coordinates) };
  const groups = items(input.coordinates).map(group);
  if (!groups.length) throw new Error("MultiPolygon needs a boundary");
  return { type: "MultiPolygon", coordinates: groups };
}
function parseBox(raw: unknown): Box | null {
  if (raw == null) return null;
  const values = items(raw);
  if (values.length !== 4) throw new Error("Use [west, south, east, north] for a match-only rectangle");
  const [w, s] = coordinates(values.slice(0, 2)),
    [e, n] = coordinates(values.slice(2));
  if (s >= n || w === e) throw new Error("Invalid match-only rectangle");
  return [w, s, e, n];
}
export function parseNotice(raw: unknown, now: Date): Notice {
  const r = record(raw),
    type = r.kind;
  const issuedAt = at(r.issuedAt),
    effectiveAt = at(r.effectiveAt),
    expiresAt = at(r.expiresAt);
  const required = (value: unknown, max: number) => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : "");
  const issuerId = required(r.issuerId, 150),
    title = required(r.title, 180),
    source = required(r.source, 140);
  const areas = items(r.areas).map((x) => required(x, 120));
  const geometry = parseBoundary(r.geometry),
    matchBbox = parseBox(r.matchBbox);
  if (
    r.permissionConfirmed !== true ||
    !issuerId ||
    !title ||
    !source ||
    !issuedAt ||
    Date.parse(issuedAt) > +now ||
    (type !== "weather" && type !== "evacuation") ||
    !areas.length ||
    areas.length > 25 ||
    areas.some((a) => !a) ||
    (!geometry && !matchBbox) ||
    (r.effectiveAt != null && !effectiveAt) ||
    (r.expiresAt != null && !expiresAt) ||
    (expiresAt && expiresAt < (effectiveAt ?? issuedAt))
  )
    throw new Error("Invalid alert: give the issued time, source, authority identifier, named areas and a polygon or match box");
  return { issuerId, title, source, kind: type, issuedAt, effectiveAt, expiresAt, areas, geometry, matchBbox };
}
function hit(ring: Coordinate[], lon: number, lat: number): boolean {
  let inside = false;
  const anchor = ring[0]?.[0] ?? 0;
  const relative = (x: number) => ((x - anchor + 540) % 360) - 180;
  const subject = relative(lon);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (!a || !b) continue;
    if (a[1] > lat !== b[1] > lat && subject < ((relative(b[0]) - relative(a[0])) * (lat - a[1])) / (b[1] - a[1]) + relative(a[0]))
      inside = !inside;
  }
  return inside;
}
export function noticeContains(n: Pick<Notice, "geometry" | "matchBbox">, lon: number, lat: number): boolean {
  if (n.geometry) {
    const polys = n.geometry.type === "Polygon" ? [n.geometry.coordinates] : n.geometry.coordinates;
    return polys.some(([outer, ...holes]) => outer && hit(outer, lon, lat) && !holes.some((hole) => hit(hole, lon, lat)));
  }
  const box = n.matchBbox;
  if (!box) return false;
  const [w, s, e, north] = box;
  return lat >= s && lat <= north && (w <= e ? lon >= w && lon <= e : lon >= w || lon <= e);
}
export async function saveNotice(db: Database, n: Notice): Promise<boolean> {
  const now = new Date().toISOString(),
    digest = createHash("sha256").update(JSON.stringify(n)).digest("hex"),
    id = randomUUID();
  return db.transaction(async (client) => {
    const r = await client.query(
      `INSERT INTO alert_notices(id,owner_id,source,issuer_id,title,kind,issued_at,effective_at,expires_at,recorded_at,areas,geometry,match_bbox,digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14) ON CONFLICT(owner_id,digest) DO NOTHING RETURNING id`,
      [
        id,
        owner,
        n.source,
        n.issuerId,
        n.title,
        n.kind,
        n.issuedAt,
        n.effectiveAt,
        n.expiresAt,
        now,
        n.areas,
        n.geometry ? JSON.stringify(n.geometry) : null,
        n.matchBbox,
        digest,
      ],
    );
    if (!r.rowCount) return false;
    await appendEvent(client, {
      id: randomUUID(),
      type: "alert.archived",
      version: 1,
      aggregateId: id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: id,
      recordedAt: now,
      occurredAt: n.issuedAt,
      payload: { id, kind: n.kind, issuerId: n.issuerId },
    });
    return true;
  });
}
export async function localNotices(db: Database, input: EnvironmentQuery) {
  const q = validateEnvironment(input);
  const r = await db.pool.query<{
    id: string;
    title: string;
    source: string;
    kind: Notice["kind"];
    issued_at: Date;
    effective_at: Date | null;
    expires_at: Date | null;
    areas: string[];
    geometry: Boundary | null;
    match_bbox: Box | null;
  }>(
    `SELECT id::text,title,source,kind,issued_at,effective_at,expires_at,areas,geometry,match_bbox
      FROM alert_notices WHERE owner_id=$1 AND COALESCE(effective_at,issued_at) < (($2::date+1)::timestamp AT TIME ZONE $3)
      AND COALESCE(expires_at,issued_at) >= ($2::date::timestamp AT TIME ZONE $3) ORDER BY issued_at DESC LIMIT 200`,
    [owner, q.date, q.timezone],
  );
  return r.rows
    .filter((x) => noticeContains({ geometry: x.geometry, matchBbox: x.match_bbox }, q.longitude, q.latitude))
    .map((x) => ({
      id: x.id,
      title: x.title,
      source: x.source,
      kind: x.kind,
      issuedAt: x.issued_at.toISOString(),
      effectiveAt: x.effective_at?.toISOString() ?? null,
      expiresAt: x.expires_at?.toISOString() ?? null,
      areas: x.areas,
      geometry: x.geometry,
    }));
}
