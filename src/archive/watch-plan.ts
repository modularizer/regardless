/** Deterministic disk sampling; preview and collection always use the same capture keys. */
import { locationKey } from "./snapshots.js";
import type { CaptureLocation } from "./snapshots.js";

const earthRadiusKm = 6371.0088;
const deg = Math.PI / 180;
const maxPoints = 20;
const limit = () => new Error("A watch plan may contain at most 20 capture points. Increase region spacing or reduce its radius.");
type Row = Record<string, unknown>;

function object(value: unknown): Row {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid watch-plan entry");
  return value as Row;
}

function coordinate(row: Row): CaptureLocation {
  if (typeof row.latitude !== "number" || typeof row.longitude !== "number") {
    throw new Error("Each watched place or region must have numeric latitude and longitude");
  }
  const location = { latitude: row.latitude, longitude: row.longitude };
  locationKey(location); // Reuse the recorder's bounds and finite checks.
  return location;
}

function distance(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 300) {
    throw new Error(`Region ${name} must be between 1 and 300 km`);
  }
  return value;
}

function entries(value: unknown, label: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`Watch-plan ${label} must be an array`);
  return value;
}

function offset({ latitude, longitude }: CaptureLocation, eastKm: number, northKm: number): CaptureLocation {
  const radius = Math.hypot(eastKm, northKm);
  if (radius === 0) return { latitude, longitude };
  const phi = latitude * deg,
    lambda = longitude * deg,
    delta = radius / earthRadiusKm;
  const east = eastKm / radius,
    north = northKm / radius;
  // 3D unit-sphere basis at the center, avoiding divisions by cos(latitude) at poles.
  const c = Math.cos(phi),
    s = Math.sin(phi),
    l = Math.cos(lambda),
    m = Math.sin(lambda);
  const a = Math.cos(delta),
    b = Math.sin(delta);
  const x = a * c * l + b * (-east * m - north * s * l);
  const y = a * c * m + b * (east * l - north * s * m);
  const z = a * s + b * north * c;
  return { latitude: Math.atan2(z, Math.hypot(x, y)) / deg, longitude: Math.atan2(y, x) / deg };
}

function normalized(point: CaptureLocation): CaptureLocation {
  const key = locationKey(point);
  const [latitude, longitude] = key.split(",").map(Number) as [number, number];
  // 180 and -180 are the same meridian; every longitude at a pole is the same point.
  return { latitude, longitude: Math.abs(latitude) === 90 ? 0 : longitude === 180 ? -180 : longitude };
}

export function expandWatchPlan(raw: unknown): Map<string, CaptureLocation> {
  const plan = Array.isArray(raw) ? { places: raw } : object(raw);
  const places = entries(plan.places, "places"),
    regions = entries(plan.regions, "regions");
  if (places.length + regions.length > 100) throw new Error("Watch plan must contain no more than 100 entries");
  const watched = new Map<string, CaptureLocation>();
  const add = (location: CaptureLocation) => {
    const point = normalized(location);
    watched.set(locationKey(point), point);
    if (watched.size > maxPoints) throw limit();
  };
  for (const item of places) add(coordinate(object(item)));
  for (const item of regions) {
    const region = object(item);
    if (typeof region.name !== "string" || !region.name.trim() || region.name.trim().length > 100) {
      throw new Error("Each watched region needs a name up to 100 characters");
    }
    const center = normalized(coordinate(region));
    const radius = distance(region.radiusKm, "radius"),
      spacing = distance(region.spacingKm, "spacing");
    const extent = Math.floor(radius / spacing);
    // The central row alone proves oversized regions invalid before any point generation.
    if (2 * extent + 1 > maxPoints) throw limit();
    // Count eligible lattice coordinates (at most 19 rows after precheck) before projecting them.
    const extentByRow = Array.from({ length: 2 * extent + 1 }, (_, i) => {
      const row = i - extent;
      return Math.floor(Math.sqrt(Math.max(0, (radius / spacing) ** 2 - row ** 2)) + 1e-12);
    });
    if (extentByRow.reduce((sum, n) => sum + 2 * n + 1, 0) > maxPoints) throw limit();
    add(center);
    for (const [i, width] of extentByRow.entries()) {
      const north = i - extent;
      for (let east = -width; east <= width; east++) {
        if (east !== 0 || north !== 0) add(offset(center, east * spacing, north * spacing));
      }
    }
  }
  if (!watched.size) throw new Error("Provide at least one watched place or region");
  return watched;
}

export function watchPlanPreview(raw: unknown) {
  const points = [...expandWatchPlan(raw)].map(([key, location]) => ({ key, ...location }));
  return { count: points.length, points };
}
