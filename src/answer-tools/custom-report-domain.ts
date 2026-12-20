/** Same plain-data report validation for both browser and hosted stores. */
import type { ReportArt } from "./report-art.js";
import type { Theme } from "./appearance-domain.js";
export interface ReportRules { iconIds: ReadonlySet<string>; illustrationIds: ReadonlySet<string>; parseTheme(input: unknown): Theme }

type ReportField = { id: string; label: string; required?: boolean; art?: ReportArt } & (
  | { kind: "choice"; options: string[]; optionArt?: (ReportArt | null)[] }
  | { kind: "scale"; min: number; max: number; unit?: string }
  | { kind: "number"; min?: number; max?: number; unit?: string }
  | { kind: "text" }
);
export interface CustomReportSpec {
  title: string;
  summary?: string;
  theme?: Theme;
  art?: ReportArt;
  fields: ReportField[];
}
type ReportValues = Record<string, string | number>;
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
export class CustomReportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new CustomReportError("Unknown or malformed report fields.");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, multiline = false) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    (multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(value)
  )
    throw new CustomReportError("Report text is missing, too long, or contains control characters.");
  return value.trim();
}
function number(value: unknown, optional = false) {
  if (value === undefined && optional) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12)
    throw new CustomReportError("Expected a finite number in range.");
  return value === 0 ? 0 : value;
}
function parseArt(raw: unknown, rules: ReportRules): ReportArt {
  const { icon, illustration } = object(raw, ["icon", "illustration"]);
  const assets: ReportArt = {};
  if (icon !== undefined) {
    if (typeof icon !== "string" || !rules.iconIds.has(icon)) throw new CustomReportError("Choose an icon from the report art catalog.");
    assets.icon = icon;
  }
  if (illustration !== undefined) {
    if (typeof illustration !== "string" || !rules.illustrationIds.has(illustration))
      throw new CustomReportError("Choose an illustration from the report art catalog.");
    assets.illustration = illustration;
  }
  if (!assets.icon && !assets.illustration) throw new CustomReportError("Choose at least one report art asset.");
  return assets;
}
function parseField(raw: unknown, rules: ReportRules): ReportField {
  const data = object(raw, ["id", "label", "kind", "options", "unit", "required", "min", "max", "art", "optionArt"]);
  if (typeof data.id !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(data.id) || Object.hasOwn(Object.prototype, data.id))
    throw new CustomReportError("Each field needs a short, safe identifier.");
  if (data.required !== undefined && typeof data.required !== "boolean")
    throw new CustomReportError("Field requirement must be true or false.");
  const base = {
    id: data.id,
    label: text(data.label, 90),
    ...(data.required === undefined ? {} : { required: data.required }),
    ...(data.art === undefined ? {} : { art: parseArt(data.art, rules) }),
  };
  const common = ["id", "label", "kind", "required", "art"];
  if (data.kind === "choice") {
    object(raw, [...common, "options", "optionArt"]);
    if (!Array.isArray(data.options) || data.options.length < 2 || data.options.length > 12)
      throw new CustomReportError("Provide 2 to 12 choices.");
    const options = data.options.map((item) => text(item, 80));
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length)
      throw new CustomReportError("Choices must be unique.");
    let optionArt: (ReportArt | null)[] | undefined;
    if (data.optionArt !== undefined) {
      if (!Array.isArray(data.optionArt) || data.optionArt.length !== options.length)
        throw new CustomReportError("Match optionArt to the choices in order; use null for an undecorated choice.");
      optionArt = data.optionArt.map((item) => (item === null ? null : parseArt(item, rules)));
    }
    return { ...base, kind: "choice", options, ...(optionArt === undefined ? {} : { optionArt }) };
  }
  if (data.kind === "text") {
    object(raw, common);
    return { ...base, kind: "text" };
  }
  if (data.kind !== "scale" && data.kind !== "number") throw new CustomReportError("Unknown report field type.");
  object(raw, [...common, "min", "max", "unit"]);
  const min = number(data.min, true),
    max = number(data.max, true);
  const unit = data.unit === undefined ? {} : { unit: text(data.unit, 24) };
  if (data.kind === "scale") {
    const low = min ?? 1,
      high = max ?? 5;
    if (!Number.isInteger(low) || !Number.isInteger(high) || high <= low || high - low > 10)
      throw new CustomReportError("Use a whole-number scale with 2 to 11 steps.");
    return { ...base, kind: "scale", min: low, max: high, ...unit };
  }
  if (min !== undefined && max !== undefined && min > max) throw new CustomReportError("Report field minimum cannot exceed maximum.");
  return { ...base, kind: "number", ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), ...unit };
}
export function parseReportSpec(input: unknown, rules: ReportRules): CustomReportSpec {
  const { title, summary, theme, art, fields } = object(input, ["title", "summary", "theme", "art", "fields"]);
  if (!Array.isArray(fields) || !fields.length || fields.length > 16) throw new CustomReportError("Use 1 to 16 report fields.");
  const parsed = fields.map((field) => parseField(field, rules));
  if (new Set(parsed.map((field) => field.id)).size !== parsed.length) throw new CustomReportError("Field identifiers must be unique.");
  return {
    title: text(title, 100),
    ...(summary === undefined ? {} : { summary: text(summary, 600, true) }),
    ...(theme === undefined ? {} : { theme: rules.parseTheme(theme) }),
    ...(art === undefined ? {} : { art: parseArt(art, rules) }),
    fields: parsed,
  };
}
export function parseCustomReportValues(spec: CustomReportSpec, input: unknown): ReportValues {
  const data = object(
    input,
    spec.fields.map((field) => field.id),
  );
  const result: ReportValues = {};
  for (const field of spec.fields) {
    const value = data[field.id];
    if (value === undefined) {
      if (field.required) throw new CustomReportError(field.label + " is required.");
      continue;
    }
    if (field.kind === "text") result[field.id] = text(value, 2000, true);
    else if (field.kind === "choice") {
      if (typeof value !== "string" || !field.options.includes(value))
        throw new CustomReportError("Choose an offered value for " + field.label + ".");
      result[field.id] = value;
    } else {
      const numeric = number(value);
      if (
        numeric === undefined ||
        (field.min !== undefined && numeric < field.min) ||
        (field.max !== undefined && numeric > field.max) ||
        (field.kind === "scale" && !Number.isInteger(numeric))
      )
        throw new CustomReportError(field.label + " is outside its allowed values.");
      result[field.id] = numeric;
    }
  }
  if (!Object.keys(result).length) throw new CustomReportError("Enter at least one report value.");
  return result;
}

export function parseReportSubmission(input: unknown, rules: ReportRules) {
  const data = object(input, ["id", "spec", "values"]);
  if (typeof data.id !== "string" || !uuid.test(data.id)) throw new CustomReportError("Invalid custom report ID.");
  const id = data.id,
    spec = parseReportSpec(data.spec, rules),
    values = parseCustomReportValues(spec, data.values);
  return { id, spec, values };
}
