/** Shared weather SVG and render constraints; no encoder or privileged APIs. */
import { paletteFor, parseTheme, type Theme } from "./appearance.js";

export class ServerVisualError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export const renderFormats = ["svg", "png", "gif", "mp4"] as const;
const conditions = ["sunny", "partly-cloudy", "cloudy", "rain", "snow", "wind", "fog", "aurora", "neutral"] as const;
export type RenderFormat = (typeof renderFormats)[number];
type Condition = (typeof conditions)[number];
interface Visual {
  format: RenderFormat;
  condition: Condition;
  isDay: boolean;
  title: string;
  detail: string;
  theme?: Theme;
}

export function parseServerVisual(input: unknown): Visual {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !["format", "condition", "isDay", "title", "detail", "theme"].includes(k))
  )
    throw new ServerVisualError("Unknown visual field.");
  const data = input as Record<string, unknown>;
  const format = renderFormats.find((f) => f === data.format),
    condition = conditions.find((c) => c === data.condition);
  if (!format || !condition) throw new ServerVisualError("Choose a supported illustration and output format.");
  if (data.isDay !== undefined && typeof data.isDay !== "boolean") throw new ServerVisualError("isDay must be true or false.");
  const line = (value: unknown, max: number, fallback = "") => {
    if (value === undefined) return fallback;
    if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f\ufffe\uffff]|[\ud800-\udfff]/u.test(value))
      throw new ServerVisualError("Use short, single-line text.");
    return value.trim();
  };
  const name = condition.replaceAll("-", " ");
  return {
    format,
    condition,
    isDay: data.isDay !== false,
    title: line(data.title, 50, name[0]?.toUpperCase() + name.slice(1)),
    detail: line(data.detail, 75),
    ...(data.theme === undefined ? {} : { theme: parseTheme(data.theme) }),
  };
}
const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const cloud = (x: number, y: number, pale: string) =>
  `<path d="M0 59a27 27 0 0 1 27-27 38 38 0 0 1 72-4 31 31 0 0 1 37 31 22 22 0 0 1-22 22H23A23 23 0 0 1 0 59Z" transform="translate(${x} ${y})" fill="${pale}"/>`;
export function weatherIllustrationSvg(v: Visual, frame: number, theme: Theme, identity = "weather") {
  const palette = paletteFor(theme);
  const { condition: c, isDay: day } = v;
  const swing = Math.round(8 * Math.sin((frame * Math.PI) / 8));
  const sun = day
    ? `<circle cx="468" cy="83" r="37" fill="#ffdc92"/><circle cx="468" cy="83" r="48" fill="none" stroke="#ffdc92" opacity=".42" stroke-width="2"/>`
    : `<path d="M461 44a40 40 0 1 0 42 59 40 40 0 0 1-42-59Z" fill="#f2e2b9"/>`;
  const useSun = c === "sunny" || c === "partly-cloudy" || c === "neutral" || c === "aurora";
  const clouds = ["partly-cloudy", "cloudy", "rain", "snow"].includes(c);
  const drops = Array.from({ length: 16 }, (_, i) => {
    const x = ((i * 59 + 17) % 580) + 30,
      y = ((i * 23 + frame * (c === "rain" ? 8 : 4)) % 94) + 125;
    return c === "snow"
      ? `<circle cx="${x}" cy="${y}" r="${2 + (i % 3)}" fill="#f5fbff" opacity=".84"/>`
      : `<path d="M${x} ${y}l-6 15" stroke="#bfe6ff" stroke-width="2.5" stroke-linecap="round" opacity=".73"/>`;
  }).join("");
  const decorative =
    c === "wind"
      ? `<path d="M315 105q75-24 103 2t85-14M345 131q92-18 133 1t91-21M280 152q100-21 145 11" fill="none" stroke="#f5f9ee" stroke-width="4" opacity=".67" transform="translate(${swing} 0)"/>`
      : c === "fog"
        ? `<path d="M0 132Q250 105 640 133M0 151Q280 120 640 147M0 175Q240 151 640 166" fill="none" stroke="#eff5ef" stroke-width="17" opacity=".40" transform="translate(0 ${swing})"/>`
        : c === "aurora"
          ? `<path d="M8 152C180 28 255 163 395 76S555 71 640 25" fill="none" stroke="#67ffaf" stroke-width="19" opacity=".45" transform="translate(0 ${swing})"/><path d="M8 160C180 39 255 173 395 83S555 81 640 33" fill="none" stroke="#c5a2ff" stroke-width="9" opacity=".58"/>`
          : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-label="Weather illustration" data-theme="${palette.id}">
<defs><linearGradient id="sky-${identity}" x2="0" y2="1"><stop stop-color="${day && c !== "aurora" ? palette.ridge : "#12233e"}"/><stop offset="1" stop-color="${day && c !== "aurora" ? palette.line : palette.ridge}"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#sky-${identity})"/>
<ellipse cx="436" cy="113" rx="220" ry="113" fill="${palette.accent}" opacity=".12"/>
${useSun ? `<g transform="translate(0 ${swing / 2})">${sun}</g>` : ""}${clouds ? cloud(354 + swing, 29, "#a9c3d1") + cloud(414 - swing, 65, "#d8e8ec") : ""}
<path d="M0 229L89 151l82 67 90-110 109 111 97-84 115 90 58-37v180H0Z" fill="${palette.ridge}"/>
<path d="M0 256l116-65 76 37 71-59 113 80 105-46 159 45v112H0Z" fill="${palette.dark}"/>
<path d="M0 269q133-49 256-7t384-17v115H0Z" fill="#222b30"/>
${decorative}${c === "rain" || c === "snow" ? drops : ""}
<rect x="0" y="255" width="640" height="105" fill="${palette.dark}" opacity=".95"/>
<rect x="28" y="268" width="16" height="3" rx="1.5" fill="${palette.accent}"/>
<text x="50" y="280" fill="#c3dfcf" font-family="sans-serif" font-weight="bold" font-size="11" letter-spacing="2">REGARDLESS  /  WEATHER ILLUSTRATION</text>
<text x="28" y="315" fill="#f3fbf5" font-family="sans-serif" font-weight="bold" font-size="24">${escape(v.title)}</text>
<text x="29" y="338" fill="#d6e6df" font-family="sans-serif" font-size="12">${escape(v.detail || "Illustrated conditions · Not a camera image or measurement")}</text>
</svg>`;
}

export type VisualFrames = { format: RenderFormat; width: number; height: number; frameSvg: (frame: number) => string };
export function validateRenderDimensions(format: RenderFormat, width: number, height: number) {
  const area = width * height;
  const animated = format === "gif" || format === "mp4";
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 280 ||
    width > 960 ||
    height < 64 ||
    height > 3600 ||
    area > (animated ? 1_650_000 : 2_500_000) ||
    (format === "mp4" && (width % 2 !== 0 || height % 2 !== 0))
  )
    throw new ServerVisualError("Render dimensions are out of range for this format. Render fewer components or choose SVG or PNG.");
}
