/** Weather narratives with explicitly supplied, ordered data and bounded SVG output. */
import type { paletteFor } from "./appearance.js";

export const weatherComponentIds = ["forecast-comparison", "condition-timeline"] as const;
const conditions = ["sunny", "partly-cloudy", "cloudy", "rain", "snow", "wind", "fog", "aurora", "neutral"] as const;
type Condition = (typeof conditions)[number];
type Row = { label: string; value: number | null };
type Period = { label: string; condition: Condition; temperature?: number | null; precipitationProbability?: number | null };
export type WeatherComponent =
  | { type: "forecast-comparison"; heading: string; target: string; unit?: string; forecasts: Row[]; observed?: number | null }
  | { type: "condition-timeline"; heading: string; unit?: string; periods: Period[] };
export class WeatherComponentError extends Error {
  readonly status = 400;
}
function obj(x: unknown, keys: string[]): Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x) || Object.keys(x).some((k) => !keys.includes(k)))
    throw new WeatherComponentError("Unexpected weather component field.");
  return x as Record<string, unknown>;
}
function text(x: unknown, max: number) {
  if (typeof x !== "string" || !x.trim() || x.length > max || /[\p{Cc}\p{Cf}\ud800-\udfff\ufffe\uffff]/u.test(x))
    throw new WeatherComponentError("Use short, plain component labels.");
  return x.trim();
}
function value(x: unknown, min = -1e12, max = 1e12) {
  if (x === null) return null;
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max)
    throw new WeatherComponentError("Weather component value is out of range.");
  return x;
}
function rows<T extends { label: string }>(x: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(x) || x.length < 1 || x.length > 12) throw new WeatherComponentError("Provide one to twelve ordered readings.");
  const result = x.map(parse);
  if (new Set(result.map((row) => row.label.toLowerCase())).size !== result.length)
    throw new WeatherComponentError("Give each reading a distinct label.");
  return result;
}
export function parseWeatherComponent(x: unknown): WeatherComponent {
  const { type } = obj(x, ["type", "heading", "target", "unit", "forecasts", "observed", "periods"]);
  const base = ["type", "heading", "unit"];
  if (type === "forecast-comparison") {
    const y = obj(x, [...base, "target", "forecasts", "observed"]);
    return {
      type,
      heading: text(y.heading, 100),
      target: text(y.target, 100),
      ...(y.unit === undefined ? {} : { unit: text(y.unit, 24) }),
      forecasts: rows(y.forecasts, (row) => {
        const r = obj(row, ["label", "value"]);
        return { label: text(r.label, 64), value: value(r.value) };
      }),
      ...(y.observed === undefined ? {} : { observed: value(y.observed) }),
    };
  }
  if (type === "condition-timeline") {
    const y = obj(x, [...base, "periods"]);
    return {
      type,
      heading: text(y.heading, 100),
      ...(y.unit === undefined ? {} : { unit: text(y.unit, 24) }),
      periods: rows(y.periods, (row) => {
        const r = obj(row, ["label", "condition", "temperature", "precipitationProbability"]);
        const condition = conditions.find((c) => c === r.condition);
        if (!condition) throw new WeatherComponentError("Use a known weather condition.");
        return {
          label: text(r.label, 64),
          condition,
          ...(r.temperature === undefined ? {} : { temperature: value(r.temperature) }),
          ...(r.precipitationProbability === undefined ? {} : { precipitationProbability: value(r.precipitationProbability, 0, 100) }),
        };
      }),
    };
  }
  throw new WeatherComponentError("Unknown weather component.");
}
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function fit(input: string, pixels: number, size: number) {
  let result = "",
    width = 0;
  for (const ch of input) {
    width += size * (/[MW@%]/.test(ch) ? 0.94 : /[ .,:il]/.test(ch) ? 0.34 : 0.65);
    if (width > pixels - size) return result.trimEnd() + "…";
    result += ch;
  }
  return result;
}
function svgText(x: number, y: number, size: number, fill: string, content: string, { heavy = false, serif = false, end = false } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-family="${serif ? "Georgia,serif" : "DejaVu Sans,sans-serif"}" font-weight="${heavy ? 700 : 400}" fill="${fill}"${end ? ' text-anchor="end"' : ""}>${escape(content)}</text>`;
}
const number = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 5 });
const n = (x: number) => (x !== 0 && (Math.abs(x) < 0.001 || Math.abs(x) >= 1e7) ? x.toExponential(2) : number.format(x));
const paths: Record<Condition, string> = {
  sunny: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  "partly-cloudy": '<circle cx="9" cy="8" r="4"/><path d="M9 2V1M3 8H1m8 11h11a3 3 0 0 0 0-6 5 5 0 0 0-9-2 4 4 0 0 0-2 8Z"/>',
  cloudy: '<path d="M7 18h12a4 4 0 0 0 1-8 6 6 0 0 0-11-1 5 5 0 1 0-2 9Z"/>',
  rain: '<path d="M7 14h12a3 3 0 0 0 1-6A6 6 0 0 0 9 7a4 4 0 1 0-2 7Zm0 3-2 4m8-4-2 4m8-4-2 4"/>',
  snow: '<path d="M12 3v18M4 7l16 10M4 17 20 7M9 4l3 3 3-3M9 20l3-3 3 3"/>',
  wind: '<path d="M2 8h13a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h10a3 3 0 1 1-3 3"/>',
  fog: '<path d="M5 9a4 4 0 0 1 6-2 4 4 0 0 1 7 2M3 12h18M5 16h14M8 20h8"/>',
  aurora: '<path d="M2 17C5 5 12 21 22 6M2 13C5 2 12 17 22 3M4 21c4-7 10 0 17-7"/>',
  neutral: '<path d="M5 12h14"/>',
};
const labelFor = (c: Condition) => (c === "neutral" ? "Not reported" : c.charAt(0).toUpperCase() + c.slice(1).replaceAll("-", " "));
export function renderWeatherComponent(c: WeatherComponent, width: number, p: ReturnType<typeof paletteFor>, _frame: number) {
  const pad = width < 400 ? 18 : 24,
    inner = width - pad * 2,
    headline = width < 400 ? 26 : 32;
  const ink = p.dark,
    line = p.line;
  const tokens = c.heading.split(/\s+/);
  const words: string[] = [];
  let first = "";
  while (tokens.length) {
    const candidate = [first, tokens[0]].filter(Boolean).join(" ");
    if (fit(candidate, inner, headline) !== candidate) break;
    first = candidate;
    tokens.shift();
  }
  if (!first) first = fit(tokens.shift() ?? c.heading, inner, headline);
  words.push(first);
  if (tokens.length) words.push(fit(tokens.join(" "), inner, headline));
  let y = 79 + words.length * headline;
  const layers = [
    `<rect x="${pad}" y="22" width="18" height="4" rx="2" fill="${p.ridge}"/>`,
    svgText(pad + 25, 29, 11, ink, c.type === "forecast-comparison" ? "FORECAST HISTORY" : "WEATHER TIMELINE", { heavy: true }),
    ...words.map((w, i) => svgText(pad, 63 + i * (headline + 3), headline, ink, w, { serif: true, heavy: true })),
  ];
  if (c.type === "condition-timeline") {
    for (const [i, r] of c.periods.entries()) {
      const rowY = y + i * 56;
      layers.push(
        `<line x1="${pad}" x2="${width - pad}" y1="${rowY - 4}" y2="${rowY - 4}" stroke="${line}" opacity=".65"/>`,
        `<circle cx="${pad + 18}" cy="${rowY + 22}" r="17" fill="${p.accent}" opacity=".38"/><g transform="translate(${pad + 7} ${rowY + 11}) scale(.92)" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[r.condition]}</g>`,
        svgText(pad + 46, rowY + 17, 13, ink, fit(r.label, inner * 0.51, 13), { heavy: true }),
        svgText(pad + 46, rowY + 36, 12, ink, labelFor(r.condition)),
      );
      const temperature = r.temperature != null ? n(r.temperature) + (c.unit ? " " + c.unit : "") : "—";
      const chance = r.precipitationProbability != null ? n(r.precipitationProbability) + "% precip" : "— precip";
      layers.push(
        svgText(width - pad, rowY + 18, 15, ink, fit(temperature, inner * 0.36, 15), { heavy: true, end: true }),
        svgText(width - pad, rowY + 36, 11, ink, chance, { end: true }),
      );
    }
    y += c.periods.length * 56;
    layers.push(svgText(pad, y + 14, 10, ink, "—  Not supplied"));
    y += 37;
  } else {
    const observed = c.observed;
    const reading = (v: number) => n(v) + (c.unit ? " " + c.unit : "");
    layers.push(svgText(pad, y - 9, 13, ink, fit("Target · " + c.target, inner, 13)));
    const obs = observed == null ? "No observation supplied" : reading(observed);
    layers.push(
      `<rect x="${pad}" y="${y + 2}" width="${inner}" height="49" rx="8" fill="${p.accent}" fill-opacity=".5"/>`,
      svgText(pad + 11, y + 22, 10, ink, "OBSERVED", { heavy: true }),
      svgText(pad + 11, y + 40, 14, ink, fit(obs, inner - 24, 14), { heavy: true }),
    );
    y += 67;
    const values = c.forecasts.flatMap((r) => (r.value === null ? [] : [r.value]));
    if (observed != null) values.push(observed);
    const low = Math.min(...values),
      high = Math.max(...values),
      left = pad + Math.round(inner * 0.42),
      right = width - pad - 5;
    const pos = (v: number) => Math.round(high === low ? (left + right) / 2 : left + ((right - left) * (v - low)) / (high - low));
    layers.push(svgText(pad, y, 10, ink, "FORECAST VINTAGES  /  EARLIEST FIRST", { heavy: true }));
    y += 14;
    if (observed != null && values.length)
      layers.push(
        `<line x1="${pos(observed)}" x2="${pos(observed)}" y1="${y}" y2="${y + c.forecasts.length * 43}" stroke="${p.ridge}" stroke-dasharray="3 4" opacity=".7"/>`,
      );
    for (const [i, r] of c.forecasts.entries()) {
      const rowY = y + i * 43;
      layers.push(
        svgText(pad, rowY + 18, 12, ink, fit(r.label, left - pad - 12, 12), { heavy: true }),
        svgText(pad, rowY + 34, 11, ink, r.value === null ? "Not supplied" : fit(reading(r.value), left - pad - 12, 11)),
      );
      if (r.value !== null) {
        const at = pos(r.value);
        layers.push(
          `<line x1="${left}" x2="${right}" y1="${rowY + 22}" y2="${rowY + 22}" stroke="${line}" opacity=".52"/><circle cx="${at}" cy="${rowY + 22}" r="5" fill="${p.accent}" stroke="${ink}" stroke-width="1.5"/>`,
        );
      }
    }
    y += c.forecasts.length * 43 + 18;
  }
  return {
    height: y,
    markup:
      `<rect x=".5" y=".5" width="${width - 1}" height="${y - 1}" rx="16" fill="${p.paper}" stroke="${line}" stroke-opacity=".55"/>` +
      layers.join(""),
  };
}
