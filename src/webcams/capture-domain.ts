/** Common validation for browser and host webcam captures. */
import { ClassificationError } from "../webcam-classification/contract.js";

export const cameraIdPattern = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const captureSlotMs = 10 * 60_000;
export interface Camera {
  id: string; label: string; credit: string; latitude: number; longitude: number;
  source: { kind: "https"; url: URL } | { kind: "file"; path: string };
}
export function snapshotUrl(raw: string): URL {
  if (raw.length > 2048) throw new Error("Snapshot URL is too long");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      !url.hostname.includes(".") || /^[0-9.]+$/.test(url.hostname) || url.hostname.endsWith(".") ||
      [".localhost", ".local", ".internal", ".lan"].some(suffix => url.hostname.endsWith(suffix)) || url.hostname.startsWith("["))
    throw new Error("Use a public direct HTTPS image URL.");
  return url;
}
const allowed = ["url", "cameraId", "label", "credit", "latitude", "longitude", "permissionConfirmed", "mode"];
type CaptureMode = "ocr" | "agent" | "both" | "capture";
function parseRequest(input: unknown, fromFile: boolean): { camera: Camera; mode: CaptureMode } {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((k) => !allowed.includes(k)))
    throw new ClassificationError("Use a webcam link and camera details.");
  const { url, cameraId, label, credit, latitude, longitude, permissionConfirmed, mode = "ocr" } = input as Record<string, unknown>;
  if (permissionConfirmed !== true) throw new ClassificationError("Confirm permission to capture and archive from this camera.", 403);
  if (typeof cameraId !== "string" || !cameraIdPattern.test(cameraId))
    throw new ClassificationError("Enter a lowercase camera ID (letters, numbers, or hyphens).");
  const short = (value: unknown, limit = 100) =>
    typeof value === "string" && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : "";
  const title = short(label),
    attribution = short(credit, 160);
  if (!title || !attribution) throw new ClassificationError("Enter the camera name and source credit.");
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    throw new ClassificationError("Enter valid camera coordinates.");
  if (mode !== "ocr" && mode !== "agent" && mode !== "both" && mode !== "capture")
    throw new ClassificationError("Choose capture only, OCR, an agent review task, or both.");
  const details = { id: cameraId, label: title, credit: attribution, latitude, longitude };
  if (fromFile) return { camera: { ...details, source: { kind: "file" as const, path: "" } }, mode };
  const source = (() => {
    try {
      if (typeof url === "string") return snapshotUrl(url);
    } catch {
      /* Provide one consistent validation message. */
    }
    throw new ClassificationError("Use a public HTTPS URL for a direct JPEG or PNG snapshot.");
  })();
  return { camera: { ...details, source: { kind: "https" as const, url: source } }, mode };
}

export function parseWebcamLink(input: unknown) {
  const { camera, mode } = parseRequest(input, false);
  if (camera.source.kind !== "https") throw new ClassificationError("Use a webcam snapshot link.");
  return { camera, source: camera.source.url, mode };
}
export function parseWebcamFile(input: unknown) { return parseRequest(input, true); }
