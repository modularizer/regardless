/** Standalone, data-only SVG cards for the typed board vocabulary. */
import type { BoardDisplay } from "./agent-board.js";
import type { paletteFor } from "./appearance.js";

type Block = Exclude<BoardDisplay["blocks"][number], { type: "forecast-comparison" | "condition-timeline" }>;
type Palette = ReturnType<typeof paletteFor>;
type Fragment = { height: number; markup: string };
const categories = {
  text: "FIELD NOTE",
  metrics: "AT A GLANCE",
  list: "OBSERVATIONS",
  series: "TIME SERIES",
  report: "REPORT OVERVIEW",
  weather: "WEATHER",
};
const serif = "Georgia,DejaVu Serif,serif";
const sans = "DejaVu Sans,sans-serif";
const number = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 5 });
function e(value: string) {
  return value
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, "�")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
function text(
  value: string,
  x: number,
  y: number,
  size: number,
  fill: string,
  options: { heavy?: boolean; family?: string; anchor?: "start" | "middle" | "end"; tracking?: number } = {},
) {
  return `<text x="${x}" y="${y}" fill="${fill}" font-family="${options.family ?? sans}" font-size="${size}"${options.heavy ? ' font-weight="700"' : ""}${options.anchor ? ` text-anchor="${options.anchor}"` : ""}${options.tracking ? ` letter-spacing="${options.tracking}"` : ""}>${e(value)}</text>`;
}
function rect(x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-opacity=".40"` : ""}/>`;
}
function rule(x1: number, y1: number, x2: number, y2: number, color: string, opacity = 0.55) {
  return `<line x1="${x1}" x2="${x2}" y1="${y1}" y2="${y2}" stroke="${color}" opacity="${opacity}"/>`;
}
// Conservative glyph budget approximates proportional type without shipping a font engine.
function units(value: string): number {
  return Array.from(value).reduce(
    (sum, ch) => sum + (/^[ilI'\s.,!:]$/.test(ch) ? 0.34 : /^[MW@%]$/.test(ch) ? 0.95 : /[^\u0020-\u007e]/.test(ch) ? 1 : 0.64),
    0,
  );
}
function clip(value: string, max: number) {
  if (units(value) <= max) return value;
  let part = "",
    used = 1;
  for (const ch of value) {
    const cost = units(ch);
    if (used + cost > max) break;
    part += ch;
    used += cost;
  }
  return part.trimEnd() + "…";
}
function lines(value: string, pixels: number, size: number, limit: number): string[] {
  const measure = pixels / size;
  const words = value.trim().split(/\s+/);
  const result: string[] = [];
  let line = "";
  for (const raw of words) {
    const word = clip(raw, measure);
    const combined = line ? line + " " + word : word;
    if (line && units(combined) > measure) {
      if (result.length === limit - 1) {
        result.push(clip(combined + " …", measure));
        return result;
      }
      result.push(line);
      line = word;
    } else line = combined;
  }
  if (line) result.push(line);
  return result;
}
function numerals(value: number) {
  return value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e7) ? value.toExponential(2) : number.format(value);
}
const compact = (v: number) => Math.round(v * 100) / 100;
function chartScale(low: number, high: number) {
  if (high - low < 1e-300) {
    const margin = Math.max(0.5, Math.abs(high) * 0.05);
    low -= margin;
    high += margin;
  }
  const target = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(target));
  const factor = [1, 2, 2.5, 5, 10].find((value) => value >= target / power) ?? 10;
  const step = power * factor,
    start = Math.floor(low / step),
    end = Math.ceil(high / step);
  const ticks = Array.from({ length: end - start + 1 }, (_, i) => Number(((start + i) * step).toPrecision(12)));
  return { low: ticks[0] ?? low, high: ticks.at(-1) ?? high, ticks };
}

/** Render the visual fragment at its natural height, without page chrome or interactive inputs. */
export function componentCard(block: Block, width: number, palette: Palette): Fragment {
  const w = Math.max(272, Math.floor(width));
  const pad = w < 420 ? 20 : 30;
  const inside = w - pad * 2;
  const ink = palette.dark,
    secondary = palette.dark,
    subtle = palette.line;
  const headline = w < 420 ? 26 : 34;
  const title = lines(block.heading, inside, headline, 2);
  let y = 65;
  const children = [
    rect(pad, 22, 10, 10, 3, palette.accent, ink),
    text(categories[block.type], pad + 19, 31, 10, ink, { tracking: 1.65, heavy: true }),
    ...title.map((line, i) => text(line, pad, 68 + i * (headline + 2), headline, ink, { family: serif, heavy: true })),
  ];
  y += title.length * (headline + 2) + 6;
  children.push(rule(pad, y - 8, w - pad, y - 8, subtle));
  if (block.type === "text") {
    for (const line of lines(block.text, inside, 15, 11)) {
      children.push(text(line, pad, y + 15, 15, ink));
      y += 22;
    }
  } else if (block.type === "metrics") {
    const cols = w < 380 ? 1 : w < 720 ? 2 : 3;
    const gap = 10,
      column = (inside - gap * (cols - 1)) / cols;
    const tile = 78;
    const shown = block.items.slice(0, cols === 1 ? 6 : 12);
    shown.forEach((item, i) => {
      const x = pad + (i % cols) * (column + gap),
        top = y + Math.floor(i / cols) * (tile + gap);
      children.push(rect(x, top, column, tile, 11, palette.paper, subtle));
      children.push(rect(x + 10, top + 12, 4, 10, 2, palette.accent, ink));
      children.push(text(clip(item.label, (column - 31) / 12), x + 21, top + 22, 12, secondary, { heavy: true }));
      children.push(text(numerals(item.value), x + 12, top + 51, column < 170 ? 19 : 22, ink, { family: serif, heavy: true }));
      if (item.unit) children.push(text(clip(item.unit, (column - 22) / 10), x + 12, top + 68, 10, secondary));
    });
    y += Math.ceil(shown.length / cols) * (tile + gap);
    if (block.items.length > shown.length) {
      children.push(text(`+${block.items.length - shown.length} more metrics`, pad, y + 12, 11, secondary));
      y += 18;
    }
  } else if (block.type === "list" || block.type === "report") {
    const entries =
      block.type === "list"
        ? block.items.map((item) => ({ title: item.title, detail: item.detail }))
        : block.spec.fields.map((field) => ({
            title: field.label,
            detail:
              field.kind === "choice"
                ? field.options.join(" · ")
                : field.kind === "scale"
                  ? `${field.min} to ${field.max}${field.unit ? " " + field.unit : ""}`
                  : field.kind === "number"
                    ? field.unit
                      ? `Measurement · ${field.unit}`
                      : "Measurement"
                    : "Written observation",
          }));
    if (block.type === "report") {
      children.push(text(clip(block.spec.title, inside / 16), pad, y + 15, 16, ink, { heavy: true }));
      y += 24;
      if (block.spec.summary)
        for (const line of lines(block.spec.summary, inside, 12, 2)) {
          children.push(text(line, pad, y + 13, 12, secondary));
          y += 17;
        }
    }
    const shown = entries.slice(0, 6);
    shown.forEach((item, i) => {
      const side = pad + 34;
      children.push(rule(pad, y + 2, w - pad, y + 2, subtle, 0.45));
      children.push(text(String(i + 1).padStart(2, "0"), pad, y + 23, 11, secondary, { tracking: 1 }));
      children.push(text(clip(item.title, (inside - 34) / 14), side, y + 23, 14, ink, { heavy: true }));
      y += 29;
      if (item.detail)
        for (const line of lines(item.detail, inside - 34, 12, 2)) {
          children.push(text(line, side, y + 13, 12, secondary));
          y += 17;
        }
      y += 7;
    });
    if (entries.length > shown.length) {
      children.push(
        text(`+${entries.length - shown.length} more ${block.type === "report" ? "fields" : "items"}`, pad, y + 14, 11, secondary),
      );
      y += 19;
    }
  } else if (block.type === "series") {
    const points = block.points;
    const values = points.map((p) => p.value);
    const { low, high, ticks } = chartScale(Math.min(...values), Math.max(...values));
    if (block.unit) {
      children.push(text(clip(block.unit, inside / 12), pad, y + 13, 12, secondary, { heavy: true }));
      y += 23;
    }
    const left = pad + 67,
      right = w - pad - 5,
      top = y + 12,
      bottom = top + (w < 420 ? 147 : 170);
    const px = (i: number) => compact(left + (right - left) * (points.length <= 1 ? 0.5 : i / (points.length - 1)));
    const py = (value: number) => compact(bottom - (bottom - top) * ((value - low) / (high - low)));
    for (const v of ticks) {
      const at = py(v);
      children.push(rule(left, at, right, at, subtle, 0.65));
      children.push(text(clip(numerals(v), 8), left - 8, at + 4, 10, secondary, { anchor: "end" }));
    }
    if (low < 0 && high > 0) children.push(rule(left, py(0), right, py(0), ink, 0.25));
    if (points.length > 1) {
      const coordinates = points.map((point, i) => `${px(i)},${py(point.value)}`).join(" ");
      children.push(
        `<polygon points="${px(0)},${bottom} ${coordinates} ${px(points.length - 1)},${bottom}" fill="${palette.accent}" opacity=".28"/>`,
      );
      children.push(
        `<polyline points="${coordinates}" fill="none" stroke="${ink}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    points.forEach((point, i) => {
      if (points.length <= 12 || i === points.length - 1)
        children.push(
          `<circle cx="${px(i)}" cy="${py(point.value)}" r="3.5" fill="${palette.accent}" stroke="${ink}" stroke-width="1.5"/>`,
        );
    });
    const indexes = points.length <= 2 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1];
    for (const i of indexes) {
      const point = points[i];
      if (!point) continue;
      const anchor = points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle";
      children.push(text(clip(point.label, (right - left) / (indexes.length * 10.5)), px(i), bottom + 18, 10, secondary, { anchor }));
    }
    // Use the true observed range, not the artificial flat-line plotting bounds.
    const last = values.at(-1);
    if (last !== undefined)
      children.push(
        text(
          clip(`${points.length} samples   ·   Latest ${numerals(last)}${block.unit ? " " + block.unit : ""}`, inside / 11),
          pad,
          bottom + 43,
          11,
          secondary,
        ),
      );
    y = bottom + 49;
  }
  const height = y + pad;
  return { height, markup: rect(0.5, 0.5, w - 1, height - 1, 17, palette.paper, subtle) + children.join("") };
}
