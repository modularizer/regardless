/** Portable metadata and chronological invariants for georeferenced imagery. */
import { locationKey } from "../archive/location-key.js";
import { validDay } from "../weather/model.js";
import { cameraIdPattern } from "../webcams/capture-domain.js";
import { radarDetails, rasterRadarMetadata, type RadarMetadata } from "./radar.js";

const timestamp = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
export type Kind = "forecast" | "observation";
export type Bounds = [west: number, south: number, east: number, north: number];

export interface RasterMetadata {
  productId: string;
  label: string;
  credit: string;
  kind: Kind;
  validAt: string;
  issuedAt: string | null;
  bbox: Bounds;
  radar?: RadarMetadata;
}

function asTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || !timestamp.test(value) || !validDay(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) {
    throw new Error(field + " must be an ISO timestamp with an explicit timezone");
  }
  return new Date(value).toISOString();
}

export function rasterManifest(value: unknown): { metadata: RasterMetadata; file: unknown; url: unknown }[] {
  if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error("Configure one to 32 raster frames");
  return value.map((input: unknown) => {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid raster frame");
    const { productId, label, credit, kind, validAt, issuedAt, bbox, permissionConfirmed, url, file, radar } = input as Record<
      string,
      unknown
    >;
    if (
      typeof productId !== "string" ||
      !cameraIdPattern.test(productId) ||
      typeof label !== "string" ||
      !label.trim() ||
      label.length > 100 ||
      typeof credit !== "string" ||
      !credit.trim() ||
      credit.length > 160 ||
      (kind !== "forecast" && kind !== "observation") ||
      permissionConfirmed !== true
    ) {
      throw new Error("Each frame needs a product ID, label, credit, kind, and confirmed recording permission");
    }
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((value) => typeof value === "number" && Number.isFinite(value))) {
      throw new Error("bbox must be [west, south, east, north]");
    }
    const [west, south, east, north] = bbox as Bounds;
    if (
      west < -180 ||
      west > 180 ||
      east < -180 ||
      east > 180 ||
      west === east ||
      (west === 180 && east === -180) ||
      south < -90 ||
      north > 90 ||
      south >= north
    )
      throw new Error("Invalid raster bounds");
    const valid = asTimestamp(validAt, "validAt");
    const issued = kind === "forecast" ? asTimestamp(issuedAt, "issuedAt") : null;
    if ((issued && issued > valid) || (kind === "observation" && issuedAt != null)) throw new Error("Invalid issue time for frame");
    const metadata: RasterMetadata = {
      productId,
      label: label.trim(),
      credit: credit.trim(),
      kind,
      validAt: valid,
      issuedAt: issued,
      bbox: [west, south, east, north] as Bounds,
    };
    const details = rasterRadarMetadata(productId, kind, valid, issued, radar);
    if (details) metadata.radar = details;
    return { metadata, file, url };
  });
}

export type RasterQuery = { latitude: number; longitude: number; date: string; timezone: string };
export function validateRasterQuery(query: RasterQuery) {
  locationKey(query);
  if (!validDay(query.date) || typeof query.timezone !== "string" || query.timezone.length > 64)
    throw new Error("Invalid raster date or timezone");
  new Intl.DateTimeFormat("en", { timeZone: query.timezone });
}

export function rasterCoverage([west, south, east, north]: Bounds, { latitude, longitude }: RasterQuery) {
  if (latitude < south || latitude > north) return false;
  const covers = (lon: number) => west < east ? (lon >= west && lon <= east) : (lon >= west || lon <= east);
  return covers(longitude) || (Math.abs(longitude) === 180 && covers(-longitude));
}

export function validateRasterCapture(frame: RasterMetadata, image: { mime: string }, retrievedAt: string) {
  if (frame.radar && image.mime !== "image/png") throw new Error("Radar needs PNG to preserve transparent no-data");
  if (frame.kind === "forecast" ? !frame.issuedAt || frame.issuedAt > retrievedAt : frame.validAt > retrievedAt)
    throw new Error("Frame issue or observation time cannot be after retrieval");
}

export const rasterFrameLimit = 1200;
export const rasterId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type RasterIdentity = { id: string; width: number; height: number; retrievedAt: string };

export function rasterDisplay(frame: RasterMetadata, identity: RasterIdentity) {
  const { productId, label, credit, kind, validAt, issuedAt, bbox, radar } = frame;
  return {
    ...identity, productId, label, credit, kind, validAt, issuedAt, bbox,
    ...(radar ? { radar: radarDetails(radar, validAt, issuedAt) } : {}),
  };
}
