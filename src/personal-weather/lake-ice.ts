/** Private measurements from a particular observation; spot samples do not imply lake-wide conditions. */
export interface LakeIceSpot {
  label?: string;
  latitude?: number;
  longitude?: number;
  thicknessCm: number;
}

export interface LakeIceDetails {
  coveragePct?: number;
  minThicknessCm?: number;
  maxThicknessCm?: number;
  averageThicknessCm?: number;
  spots?: LakeIceSpot[];
}

const thicknessCeilingCm = 1000;
const spotCountLimit = 20;
const spotLabelLimit = 100;

function fields(input: unknown, allowed: readonly string[], invalid: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input) || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new Error(invalid);
  }
  return input as Record<string, unknown>;
}

function numberInRange(input: unknown, min: number, max: number, invalid: string): number {
  if (typeof input !== "number" || !Number.isFinite(input) || input < min || input > max) {
    throw new Error(invalid);
  }
  return input === 0 ? 0 : input;
}

function thickness(input: unknown, label: string): number {
  return numberInRange(input, 0, thicknessCeilingCm, `${label} must be between 0 and ${thicknessCeilingCm} cm.`);
}

function parseSpot(input: unknown, i: number): LakeIceSpot {
  const name = `Ice spot ${i + 1}`;
  const row = fields(input, ["label", "latitude", "longitude", "thicknessCm"], `${name} has unknown or malformed fields.`);
  const output: LakeIceSpot = { thicknessCm: thickness(row.thicknessCm, `${name} thickness`) };
  if (Object.hasOwn(row, "label")) {
    if (typeof row.label !== "string" || row.label.length > spotLabelLimit || /[\u0000-\u001f\u007f]/u.test(row.label)) {
      throw new Error(`${name} label must be one line of ${spotLabelLimit} characters or fewer.`);
    }
    if (row.label.trim()) output.label = row.label.trim();
  }
  if (Object.hasOwn(row, "latitude") || Object.hasOwn(row, "longitude")) {
    const invalid = `Enter both a valid latitude and longitude for ice spot ${i + 1}.`;
    output.latitude = numberInRange(row.latitude, -90, 90, invalid);
    output.longitude = numberInRange(row.longitude, -180, 180, invalid);
  } else if (!output.label) {
    throw new Error(`Add a name or coordinates for ice spot ${i + 1}.`);
  }
  return output;
}

export function parseLakeIceDetails(input: unknown): LakeIceDetails {
  if (input === undefined) return {};
  const row = fields(
    input,
    ["coveragePct", "minThicknessCm", "maxThicknessCm", "averageThicknessCm", "spots"],
    "Lake ice has unknown or malformed measurement fields.",
  );
  const output: LakeIceDetails = {};
  if (Object.hasOwn(row, "coveragePct")) {
    output.coveragePct = numberInRange(row.coveragePct, 0, 100, "Lake ice coverage must be between 0 and 100%.");
  }
  for (const [key, label] of [
    ["minThicknessCm", "Thinnest ice"],
    ["maxThicknessCm", "Thickest ice"],
    ["averageThicknessCm", "Average ice thickness"],
  ] as const) {
    if (Object.hasOwn(row, key)) output[key] = thickness(row[key], label);
  }
  const { minThicknessCm, maxThicknessCm, averageThicknessCm } = output;
  if (minThicknessCm !== undefined && maxThicknessCm !== undefined && minThicknessCm > maxThicknessCm) {
    throw new Error("The thinnest ice cannot be thicker than the thickest ice.");
  }
  if (
    averageThicknessCm !== undefined &&
    ((minThicknessCm !== undefined && averageThicknessCm < minThicknessCm) ||
      (maxThicknessCm !== undefined && averageThicknessCm > maxThicknessCm))
  ) {
    throw new Error("Average ice thickness must fall between the entered thinnest and thickest values.");
  }
  if (Object.hasOwn(row, "spots")) {
    if (!Array.isArray(row.spots) || row.spots.length > spotCountLimit) {
      throw new Error(`Log up to ${spotCountLimit} individual ice spots per observation.`);
    }
    if (row.spots.length) output.spots = Array.from(row.spots, parseSpot);
  }
  return output;
}
