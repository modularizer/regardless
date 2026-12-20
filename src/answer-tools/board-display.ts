/** Schema for bounded visual components and views, shared by all render targets. */
import { parseServerVisual } from "./visual-svg.js";
import { parseCustomReportSpec, type CustomReportSpec } from "./custom-reports.js";
import { parseWeatherComponent, type WeatherComponent } from "./weather-components.js";

export class BoardError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
type Block =
  | WeatherComponent
  | { type: "text"; heading: string; text: string }
  | { type: "metrics"; heading: string; items: { label: string; value: number; unit?: string }[] }
  | { type: "list"; heading: string; items: { title: string; detail?: string }[] }
  | { type: "series"; heading: string; unit?: string; points: { label: string; value: number }[] }
  | { type: "report"; heading: string; spec: CustomReportSpec }
  | { type: "weather"; heading: string; condition: string; isDay: boolean; detail?: string };
export type BoardDisplay = { title: string; summary?: string; blocks: Block[] };
function fields(value: unknown, allow: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !allow.includes(key)))
    throw new BoardError("Unknown or malformed board field.");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
    throw new BoardError("Board text is empty or exceeds its limit.");
  return value.trim();
}
function optional(value: unknown, max: number, key: string) {
  return value === undefined ? {} : { [key]: text(value, max) };
}
function finite(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12) throw new BoardError("Board value is out of range.");
  return value;
}
function list<T>(value: unknown, max: number, map: (v: unknown) => T) {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw new BoardError("Board array is empty or exceeds its limit.");
  return Array.from(value, map);
}
export function parseBoardBlock(value: unknown): Block {
  if (
    value !== null &&
    typeof value === "object" &&
    "type" in value &&
    (value.type === "forecast-comparison" || value.type === "condition-timeline")
  )
    return parseWeatherComponent(value);
  const { type } = fields(value, ["type", "heading", "text", "items", "points", "unit", "spec", "condition", "isDay", "detail"]);
  if (type === "weather") {
    const { heading, condition, isDay, detail } = fields(value, ["type", "heading", "condition", "isDay", "detail"]);
    const visual = parseServerVisual({ format: "svg", condition, ...(isDay === undefined ? {} : { isDay }) });
    return { type, heading: text(heading, 100), condition: visual.condition, isDay: visual.isDay, ...optional(detail, 220, "detail") };
  }
  if (type === "report") {
    const { heading, spec } = fields(value, ["type", "heading", "spec"]);
    return { type, heading: text(heading, 100), spec: parseCustomReportSpec(spec) };
  }
  if (type === "text") {
    const { heading, text: body } = fields(value, ["type", "heading", "text"]);
    return { type, heading: text(heading, 100), text: text(body, 2000) };
  }
  if (type === "metrics") {
    const { heading, items } = fields(value, ["type", "heading", "items"]);
    return {
      type,
      heading: text(heading, 100),
      items: list(items, 16, (row) => {
        const { label, value, unit } = fields(row, ["label", "value", "unit"]);
        return { label: text(label, 100), value: finite(value), ...optional(unit, 30, "unit") };
      }),
    };
  }
  if (type === "list") {
    const { heading, items } = fields(value, ["type", "heading", "items"]);
    return {
      type,
      heading: text(heading, 100),
      items: list(items, 16, (row) => {
        const { title, detail } = fields(row, ["title", "detail"]);
        return { title: text(title, 100), ...optional(detail, 400, "detail") };
      }),
    };
  }
  if (type === "series") {
    const { heading, points, unit } = fields(value, ["type", "heading", "points", "unit"]);
    return {
      type,
      heading: text(heading, 100),
      ...optional(unit, 30, "unit"),
      points: list(points, 64, (row) => {
        const { label, value } = fields(row, ["label", "value"]);
        return { label: text(label, 80), value: finite(value) };
      }),
    };
  }
  throw new BoardError("Unsupported board block.");
}
export function parseBoardDisplay(value: unknown): BoardDisplay {
  const { title, summary, blocks } = fields(value, ["title", "summary", "blocks"]);
  return { title: text(title, 120), ...optional(summary, 1000, "summary"), blocks: list(blocks, 6, parseBoardBlock) };
}
