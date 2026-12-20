import { parseVisibleMeasurement, type VisibleMeasurement } from "./ocr-domain.js";
/** Only visible scene conditions, never numeric meteorological measurements. */
export type ClassificationMethod = "deterministic" | "agent";
const labels = {
  sky: ["clear", "partly-cloudy", "overcast", "not-visible", "uncertain"],
  visibility: ["clear", "reduced", "poor", "not-visible", "uncertain"],
  precipitation: ["none-visible", "rain", "snow", "mixed", "hail", "uncertain"],
  snowCover: ["none-visible", "patchy", "continuous", "not-visible", "uncertain"],
} as const;
type Labels = typeof labels;
type Conditions = { [K in keyof Labels]?: Labels[K][number] };
export interface Classification {
  result: Conditions;
  notes?: string;
  confidence?: number;
  measurements?: VisibleMeasurement[];
}
export interface Evidence {
  taskId: string;
  captureId: string;
  sha256: string;
}
export const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export class ClassificationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function record(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((k) => !keys.includes(k))) {
    throw new ClassificationError("Unexpected webcam classification fields.");
  }
  return input as Record<string, unknown>;
}
export function identifier(v: unknown) {
  if (typeof v !== "string" || !/^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(v))
    throw new ClassificationError("Use a short classifier name and version.");
  return v;
}
function field<K extends keyof Labels>(k: K, v: unknown): Labels[K][number] {
  if (typeof v !== "string" || !(labels[k] as readonly string[]).includes(v)) throw new ClassificationError("Unknown " + k + " label.");
  return v as Labels[K][number];
}
export function parseClassification(input: unknown, evidence: Evidence): Classification {
  const row = record(input, ["schema", "taskId", "captureId", "sha256", "result", "notes", "confidence", "measurements"]);
  if (row.schema !== 1 || row.taskId !== evidence.taskId || row.captureId !== evidence.captureId || row.sha256 !== evidence.sha256) {
    throw new ClassificationError("Classification is not bound to the requested image.");
  }
  const r = record(row.result ?? {}, Object.keys(labels));
  const result: Conditions = {};
  for (const key of Object.keys(labels) as (keyof Labels)[]) {
    if (Object.hasOwn(r, key)) Object.assign(result, { [key]: field(key, r[key]) });
  }
  const measurements: VisibleMeasurement[] = [];
  if (row.measurements !== undefined) {
    if (!Array.isArray(row.measurements) || row.measurements.length > 6)
      throw new ClassificationError("Include up to six visible measurements.");
    for (const input of row.measurements) {
      const { rawText, confidence } = record(input, ["rawText", "confidence"]);
      if (
        typeof rawText !== "string" ||
        (confidence !== undefined && (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1))
      ) {
        throw new ClassificationError("Visible measurements need exact instrument text and optional confidence from 0 to 1.");
      }
      const measure = parseVisibleMeasurement(rawText, confidence);
      if (!measure || measurements.some((x) => x.metric === measure.metric))
        throw new ClassificationError("Include one unambiguous labelled value and unit per measurement.");
      measurements.push(measure);
    }
  }
  if (!Object.keys(result).length && !measurements.length)
    throw new ClassificationError("Include a condition or an explicit visible instrument reading.");
  const { notes, confidence } = row;
  if (notes !== undefined && (typeof notes !== "string" || notes.length > 1000 || notes.includes("\0")))
    throw new ClassificationError("Use up to 1,000 characters of visual evidence notes.");
  if (confidence !== undefined && (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1))
    throw new ClassificationError("Confidence must be 0 to 1.");
  return {
    result,
    ...(measurements.length ? { measurements } : {}),
    ...(notes === undefined ? {} : { notes: notes.trim() }),
    ...(confidence === undefined ? {} : { confidence }),
  };
}
