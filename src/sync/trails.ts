/** Private append-only trail replicas. No map summaries or profile identifiers on the wire. */
import { parseSportsReport, checkSportsReportTime, SportsReportError, type Report } from "../sports/store-domain.js";
import { stripPrivatePhotoMetadata, type WardrobePhotoType } from "../personal-weather/photo-metadata.js";
import { webcamMaxBytes } from "../webcams/image-dimensions.js";
export const trailSyncRoute = "/api/trail-sync";
export const trailWireLimit = 5_610_000;
export type TrailReplica = { report: Report; recordedAt: string; photo?: { mime: WardrobePhotoType; base64: string } };
export type TrailResult = "inserted" | "updated" | "exists" | "conflict";
type FieldMap = Record<string, unknown>;
function fields(input: unknown, allowed: string[]): FieldMap {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)))
    throw new SportsReportError("Invalid trail replica.");
  return Object.fromEntries(Object.entries(input));
}
function base64(bytes: Uint8Array) {
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += 0x4000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000));
  return btoa(text);
}
export function encodeTrailPhoto(bytes: Uint8Array, mime: WardrobePhotoType) {
  return { mime, base64: base64(stripPrivatePhotoMetadata(bytes, mime)) };
}
export function trailPhotoBytes(photo: NonNullable<TrailReplica["photo"]>) {
  const bytes = Uint8Array.from(atob(photo.base64), value => value.charCodeAt(0));
  return Uint8Array.from(stripPrivatePhotoMetadata(bytes, photo.mime));
}
export function decodeTrailReplica(input: unknown, now = Date.now()): TrailReplica {
  const { version, report, recordedAt, photo } = fields(input, ["version", "report", "recordedAt", "photo"]);
  if (version !== 1 || typeof recordedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(recordedAt)
    || !Number.isFinite(Date.parse(recordedAt)) || new Date(recordedAt).toISOString() !== recordedAt || Date.parse(recordedAt) > now + 300_000)
    throw new SportsReportError("Invalid original trail record timestamp.");
  const result: TrailReplica = { report: parseSportsReport(report), recordedAt };
  checkSportsReportTime(result.report, Date.parse(recordedAt));
  if (photo !== undefined) {
    const { mime, base64: text } = fields(photo, ["mime", "base64"]);
    if ((mime !== "image/jpeg" && mime !== "image/png") || typeof text !== "string" || text.length > 4 * Math.ceil(webcamMaxBytes / 3))
      throw new SportsReportError("Invalid trail photo.");
    result.photo = { mime, base64: base64(trailPhotoBytes({ mime, base64: text })) };
  }
  return result;
}

export function compareTrailReplica(current: TrailReplica | null, arrived: TrailReplica): TrailResult {
  if (!current) return "inserted";
  if (current.recordedAt !== arrived.recordedAt ||
    JSON.stringify(parseSportsReport(current.report)) !== JSON.stringify(parseSportsReport(arrived.report))) return "conflict";
  if (!arrived.photo) return "exists";
  if (!current.photo) return "updated";
  return current.photo.mime === arrived.photo.mime && current.photo.base64 === arrived.photo.base64 ? "exists" : "conflict";
}
