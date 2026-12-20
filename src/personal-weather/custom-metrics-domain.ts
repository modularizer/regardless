/** Shared metric parsing and historical unit snapshots. */
export const maxDefinitions = 200;
const maxReadings = 32;
const maxMagnitude = 1e100;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const control = /[\u0000-\u001f\u007f]/u;

export interface CustomMetricDefinition {
  id: string;
  label: string;
  unit: string;
  description: string;
}
export interface CustomMetricReading {
  id: string;
  value: number;
}
export type CustomMetricSnapshot = CustomMetricReading & Pick<CustomMetricDefinition, "label" | "unit">;

export class CustomMetricError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new CustomMetricError("Unknown or malformed custom metric fields.");
  }
  return input as Record<string, unknown>;
}
function line(value: unknown, max: number, message: string, optional = false): string {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || control.test(value) || value.length > max || (!optional && !value.trim())) {
    throw new CustomMetricError(message);
  }
  return value.trim().normalize("NFC");
}
export function parseCustomMetricDefinition(input: unknown): CustomMetricDefinition {
  const { id, label, unit, description } = fields(input, ["id", "label", "unit", "description"]);
  if (typeof id !== "string" || !uuid.test(id)) throw new CustomMetricError("Invalid custom metric ID.");
  return {
    id,
    label: line(label, 80, "Enter a metric name up to 80 characters."),
    unit: line(unit, 30, "The unit must be 30 characters or fewer.", true),
    description: line(description, 300, "The description must be one line and 300 characters or fewer.", true),
  };
}

/** Canonical ID ordering makes capture retries stable regardless of form order. */
export function parseCustomMetricReadings(input?: unknown): CustomMetricReading[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maxReadings) {
    throw new CustomMetricError(`Record up to ${maxReadings} custom metrics per entry.`);
  }
  const seen = new Set<string>();
  return Array.from(input, (item: unknown) => {
    const { id, value } = fields(item, ["id", "value"]);
    if (typeof id !== "string" || !uuid.test(id) || seen.has(id))
      throw new CustomMetricError("Use a different custom metric for each reading.");
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > maxMagnitude) {
      throw new CustomMetricError("A custom metric value must be a finite number in range.");
    }
    seen.add(id);
    return { id, value: value === 0 ? 0 : value };
  }).sort((left, right) => left.id.localeCompare(right.id));
}

export function snapshotCustomMetrics(rows: readonly Pick<CustomMetricDefinition, "id" | "label" | "unit">[], readings: readonly CustomMetricReading[]): CustomMetricSnapshot[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return readings.map((reading) => {
    const metric = byId.get(reading.id);
    if (!metric) throw new CustomMetricError("A reading refers to an unknown custom metric. Pick one from your catalog.", 404);
    return { ...reading, label: metric.label, unit: metric.unit };
  });
}
