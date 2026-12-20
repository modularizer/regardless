/** Slot-preserving webcam replication. Original image bytes and deterministic evidence are immutable. */
import { cameraIdPattern, captureSlotMs } from "../webcams/capture-domain.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { ClassificationError, identifier, parseClassification, uuidPattern, type Classification } from "../webcam-classification/contract.js";

export const webcamSyncRoute = "/api/webcam-sync";
export const webcamWireLimit = 5_610_000;
export const webcamArchiveOwner = "self-hosted";

export type WebcamAnalysis = Classification & {
  captureId: string; sha256: string; classifier: string; version: string; method: "deterministic"; recordedAt: string;
};
export type WebcamFrame = {
  id: string; camera: string; label: string; credit: string; acquiredAt: string; slot: number; sha256: string;
  width: number; height: number; latitude: number; longitude: number; sourceKind: "https" | "file";
};
export type WebcamCopy = {
  frame: WebcamFrame;
  image: { mime: "image/png" | "image/jpeg"; base64: string };
  analyses: WebcamAnalysis[];
};
export type WebcamSyncResult = "inserted" | "updated" | "exists" | "conflict";

function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)))
    throw new ClassificationError("Invalid webcam replica fields.");
  return Object.fromEntries(Object.entries(input));
}
function date(input: unknown, now: number) {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input) ||
    !Number.isFinite(Date.parse(input)) || new Date(input).toISOString() !== input || Date.parse(input) > now + 5 * 60_000)
    throw new ClassificationError("Invalid webcam replica timestamp.");
  return input;
}
const line = (input: unknown, max: number) => {
  if (typeof input !== "string" || !input.trim() || input.length > max || /[\u0000-\u001f\u007f]/.test(input))
    throw new ClassificationError("Invalid webcam label or source credit.");
  return input;
};
export async function webcamDigest(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)))]
    .map(x => x.toString(16).padStart(2, "0")).join("");
}
export function encodeWebcamImage(bytes: Uint8Array, mime: WebcamCopy["image"]["mime"]) {
  let value = "";
  for (let i = 0; i < bytes.length; i += 0x4000) value += String.fromCharCode(...bytes.subarray(i,i + 0x4000));
  return { mime, base64: btoa(value) };
}
export function webcamBytes(image: WebcamCopy["image"]) {
  return Uint8Array.from(atob(image.base64), c => c.charCodeAt(0));
}
export function normalizeWebcamAnalysis(value: unknown, frame: WebcamFrame, now = Date.now()): WebcamAnalysis {
  const row = fields(value, ["captureId","sha256","classifier","version","method","recordedAt","result","notes","confidence","measurements"]);
  if (row.captureId !== frame.id || row.sha256 !== frame.sha256 || row.method !== "deterministic")
    throw new ClassificationError("Analysis must be deterministic and bound to the exact frame.");
  const recordedAt = date(row.recordedAt, now);
  if (recordedAt < frame.acquiredAt) throw new ClassificationError("Analysis cannot predate capture.");
  const classifier = identifier(row.classifier), version = identifier(row.version);
  const evidence = { captureId: frame.id, sha256: frame.sha256, taskId: frame.id };
  const raw = row.measurements;
  if (raw !== undefined && !Array.isArray(raw)) throw new ClassificationError("Expected labelled readings.");
  const measurements = Array.isArray(raw) ? raw.map(value => {
    const measurement = fields(value, ["metric","rawText","shownValue","shownUnit","value","unit","confidence"]);
    return { rawText: measurement.rawText, ...(measurement.confidence !== undefined ? { confidence: measurement.confidence } : {}) };
  }) : undefined;
  const checked = parseClassification({ schema: 1, ...evidence, result: row.result, notes: row.notes, confidence: row.confidence, measurements }, evidence);
  return { captureId: frame.id, sha256: frame.sha256, classifier, version, method: "deterministic", recordedAt, ...checked };
}
export async function decodeWebcamCopy(value: unknown, now = Date.now()): Promise<WebcamCopy> {
  const outer = fields(value, ["version","frame","image","analyses"]);
  if (outer.version !== 1 || !Array.isArray(outer.analyses) || outer.analyses.length > 25)
    throw new ClassificationError("Invalid webcam replica version or analysis count.");
  const f = fields(outer.frame, ["id","camera","label","credit","acquiredAt","slot","sha256","width","height","latitude","longitude","sourceKind"]);
  if (typeof f.id !== "string" || !uuidPattern.test(f.id) || f.id !== f.id.toLowerCase()
    || typeof f.camera !== "string" || !cameraIdPattern.test(f.camera)
    || typeof f.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(f.sha256)
    || typeof f.latitude !== "number" || !Number.isFinite(f.latitude) || Math.abs(f.latitude) > 90
    || typeof f.longitude !== "number" || !Number.isFinite(f.longitude) || Math.abs(f.longitude) > 180
    || (f.sourceKind !== "file" && f.sourceKind !== "https"))
    throw new ClassificationError("Invalid archived webcam frame.");
  const image = fields(outer.image, ["mime","base64"]);
  if ((image.mime !== "image/jpeg" && image.mime !== "image/png") || typeof image.base64 !== "string" ||
    image.base64.length > Math.ceil(webcamMaxBytes / 3) * 4) throw new ClassificationError("Invalid webcam image.");
  const bytes = webcamBytes({ mime: image.mime, base64: image.base64 });
  const inspected = inspectImageDimensions(bytes, image.mime);
  const acquiredAt = date(f.acquiredAt, now);
  const slot = Math.floor(Date.parse(acquiredAt) / captureSlotMs);
  if (f.slot !== slot || f.width !== inspected.width || f.height !== inspected.height || f.sha256 !== await webcamDigest(bytes))
    throw new ClassificationError("Frame timestamp, dimensions, or bytes did not match the archive evidence.");
  const frame: WebcamFrame = {
    id: f.id, camera: f.camera, label: line(f.label,100), credit: line(f.credit,160), acquiredAt, slot,
    sha256: f.sha256, width: inspected.width, height: inspected.height,
    latitude: f.latitude, longitude: f.longitude, sourceKind: f.sourceKind,
  };
  const analyses = outer.analyses.map(candidate => normalizeWebcamAnalysis(candidate, frame, now));
  if (new Set(analyses.map(analysisKey)).size !== analyses.length) throw new ClassificationError("Duplicate webcam analyses.");
  return { frame, image: encodeWebcamImage(bytes, inspected.mime), analyses };
}
const analysisKey = (item: WebcamAnalysis) => item.classifier + ":" + item.version;
const canonical = (value: unknown): string =>
  Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}"
  : JSON.stringify(value) ?? "null";

export function planWebcamMerge(prior: Pick<WebcamCopy,"frame"|"analyses"> | null, incoming: WebcamCopy, slotOccupied: boolean) {
  if ((!prior && slotOccupied) || (prior && canonical(prior.frame) !== canonical(incoming.frame)))
    return { result: "conflict" as const, analyses: [] };
  const existing = new Map(prior?.analyses.map(item => [analysisKey(item), item]));
  const newAnalyses: WebcamAnalysis[] = [];
  for (const item of incoming.analyses) {
    const found = existing.get(analysisKey(item));
    if (!found) newAnalyses.push(item);
    else if (canonical(found) !== canonical(item)) return { result: "conflict" as const, analyses: [] };
  }
  const result: WebcamSyncResult = !prior ? "inserted" : newAnalyses.length ? "updated" : "exists";
  return { result, analyses: newAnalyses };
}
