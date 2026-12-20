/** Versioned, immutable imagery receipt shared by both transfer adapters. */
import { rasterManifest, validateRasterCapture, type RasterMetadata } from "../environment/raster-domain.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { isReceiptId } from "./archive-sync.js";
import { encodeWebcamImage, webcamBytes, webcamDigest, type WebcamCopy } from "./webcam.js";

export const rasterArchiveOwner = "self-hosted";
export const rasterSyncRoute = "/api/sync/v1/raster";
export const rasterWireLimit = Math.ceil(webcamMaxBytes / 3) * 4 + 8_192;
export type RasterReceipt = RasterMetadata & {
  id: string; sourceKind: "file" | "https"; retrievedAt: string; sha256: string; width: number; height: number;
};
export type RasterCopy = { version: 1; frame: RasterReceipt; image: WebcamCopy["image"] };
export type RasterSyncResult = "inserted" | "exists" | "conflict";

function fields(input: unknown, allowed: readonly string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)))
    throw new Error("Invalid imagery transfer fields.");
  return Object.fromEntries(Object.entries(input)) as Record<string, unknown>;
}
export function rasterIdentity(frame: RasterMetadata, sha256: string) {
  return JSON.stringify([frame.productId, frame.kind, frame.validAt, frame.issuedAt, ...frame.bbox, sha256]);
}
export function sameRasterReceipt(a: RasterReceipt, b: RasterReceipt) {
  const canonicalRadar = (r: RasterReceipt["radar"]) => r
    ? [r.product, r.station, r.legend.map(stop => [stop.minDbz, stop.color])] : null;
  return a.id === b.id && rasterIdentity(a, a.sha256) === rasterIdentity(b, b.sha256) && a.label === b.label
    && a.credit === b.credit && a.retrievedAt === b.retrievedAt && a.sourceKind === b.sourceKind
    && a.width === b.width && a.height === b.height
    && JSON.stringify(canonicalRadar(a.radar)) === JSON.stringify(canonicalRadar(b.radar));
}

export async function decodeRasterCopy(value: unknown, now = Date.now()) {
  const outer = fields(value, ["version", "frame", "image"]);
  if (outer.version !== 1) throw new Error("Unsupported imagery receipt.");
  const f = fields(outer.frame, ["id","productId","label","credit","kind","validAt","issuedAt","bbox","radar",
    "sourceKind","retrievedAt","sha256","width","height"]);
  if (!isReceiptId(f.id) || (f.sourceKind !== "file" && f.sourceKind !== "https")
    || typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)
    || typeof f.retrievedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(f.retrievedAt)
    || !Number.isFinite(Date.parse(f.retrievedAt)) || new Date(f.retrievedAt).toISOString() !== f.retrievedAt
    || Date.parse(f.retrievedAt) > now + 300_000)
    throw new Error("Invalid imagery receipt.");
  const radar = f.radar === undefined ? undefined : fields(f.radar, ["product","station","legend"]);
  if (radar && radar.product !== f.productId) throw new Error("Radar product does not match its frame.");
  const entry = rasterManifest([{
    ...f, permissionConfirmed: true, ...(radar ? { radar: { ...radar, noData: "transparent" } } : {}),
  }])[0]!;
  const metadata = entry.metadata;
  if (metadata.validAt !== f.validAt || metadata.issuedAt !== f.issuedAt || metadata.label !== f.label || metadata.credit !== f.credit)
    throw new Error("Noncanonical imagery metadata.");
  const image = fields(outer.image, ["mime","base64"]);
  if ((image.mime !== "image/png" && image.mime !== "image/jpeg") ||
    typeof image.base64 !== "string" || image.base64.length > Math.ceil(webcamMaxBytes / 3) * 4)
    throw new Error("Invalid imagery payload.");
  const bytes = webcamBytes({ mime: image.mime, base64: image.base64 });
  const info = inspectImageDimensions(bytes, image.mime);
  validateRasterCapture(metadata, info, f.retrievedAt);
  if (f.width !== info.width || f.height !== info.height || f.sha256 !== await webcamDigest(bytes))
    throw new Error("Imagery checksum or dimensions did not match.");
  const frame: RasterReceipt = {
    ...metadata, id: f.id, sourceKind: f.sourceKind, retrievedAt: f.retrievedAt, sha256: f.sha256,
    width: info.width, height: info.height,
  };
  return { frame, bytes, mime: info.mime };
}

export function rasterCopy(frame: RasterReceipt, bytes: Uint8Array, mime: RasterCopy["image"]["mime"]): RasterCopy {
  const { id, sourceKind, retrievedAt, sha256, width, height, productId, label, credit, kind, validAt, issuedAt, bbox, radar } = frame;
  return { version: 1, frame: { id, sourceKind, retrievedAt, sha256, width, height, productId, label, credit,
    kind, validAt, issuedAt, bbox, ...(radar ? { radar } : {}) }, image: encodeWebcamImage(bytes, mime) };
}
