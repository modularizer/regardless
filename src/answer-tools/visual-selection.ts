/** Data-only component and full-view rendering. The encoder sees only first-party SVG. */
import { parseBoardBlock, parseBoardDisplay, type BoardDisplay } from "./board-display.js";
import { paletteFor, parseTheme, serverDefaultTheme, type Theme } from "./appearance.js";
import { renderWeatherComponent } from "./weather-components.js";
import { componentCard } from "./component-svg.js";
import {
  parseServerVisual,
  renderFormats,
  ServerVisualError,
  weatherIllustrationSvg,
  type VisualFrames,
} from "./visual-svg.js";

type Block = BoardDisplay["blocks"][number];
const esc = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const has = (value: object, key: string) => Object.hasOwn(value, key);
function object(input: unknown, allowed?: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input) || (allowed && Object.keys(input).some((key) => !allowed.includes(key))))
    throw new ServerVisualError("Unknown or malformed rendering option.");
  return input as Record<string, unknown>;
}

function lines(text: string, chars: number, max: number) {
  const result: string[] = [];
  for (const chunk of text.trim().split(/\n+/)) {
    let row = "";
    for (const word of chunk.trim().split(/\s+/)) {
      for (const part of word.match(new RegExp(".{1," + chars + "}", "gu")) ?? []) {
        const attempt = row ? row + " " + part : part;
        if (attempt.length > chars) {
          result.push(row);
          row = part;
        } else row = attempt;
      }
    }
    if (row) result.push(row);
  }
  if (result.length <= max) return result;
  return [...result.slice(0, max - 1), (result[max - 1] ?? "").slice(0, chars - 1).trimEnd() + "…"];
}
function weatherCard(block: Extract<Block, { type: "weather" }>, width: number, theme: Theme, frame: number, index: number) {
  const palette = paletteFor(theme);
  const title = lines(block.heading, Math.max(16, Math.floor((width - 48) / 14)), 2);
  const height = Math.round(width * 0.4) + 74 + title.length * 28;
  const details = lines(block.detail ?? "Illustrative · not an observation", Math.floor((width - 48) / 7.5), 2);
  const image = weatherIllustrationSvg(
    parseServerVisual({ format: "svg", condition: block.condition, isDay: block.isDay }),
    frame,
    theme,
    "card" + index,
  )
    // Nested portrait-height art crop leaves out the full-scene footer; all labels are rendered below.
    .replace(
      'width="640" height="360" viewBox="0 0 640 360"',
      `width="${width}" height="${height - 74 - title.length * 28}" viewBox="0 0 640 250" preserveAspectRatio="xMidYMid slice"`,
    );
  const captionY = height - 74 - title.length * 28;
  const markup = `<rect width="${width}" height="${height}" rx="14" fill="${palette.paper}"/>
${image}
<path d="M0 ${captionY}h${width}" stroke="${palette.line}"/>
<text x="22" y="${captionY + 22}" fill="${palette.dark}" font-family="sans-serif" font-weight="700" font-size="12" letter-spacing="2">WEATHER ILLUSTRATION</text>
${title.map((line, i) => `<text x="22" y="${captionY + 52 + i * 28}" fill="${palette.dark}" font-family="serif" font-size="25">${esc(line)}</text>`).join("")}
${details.map((line, i) => `<text x="22" y="${captionY + 51 + title.length * 28 + i * 15}" fill="${palette.dark}" opacity=".85" font-size="12" font-family="sans-serif">${esc(line)}</text>`).join("")}`;
  return { height, markup };
}
function card(block: Block, width: number, theme: Theme, frame: number, index: number) {
  if (block.type === "forecast-comparison" || block.type === "condition-timeline")
    return renderWeatherComponent(block, width, paletteFor(theme), frame);
  return block.type === "weather" ? weatherCard(block, width, theme, frame, index) : componentCard(block, width, paletteFor(theme));
}
function wrap(width: number, height: number, theme: Theme, label: string, markup: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}" data-theme="${paletteFor(theme).id}">${markup}</svg>`;
}
function boardPicture(view: BoardDisplay, width: number, theme: Theme, frame: number) {
  const palette = paletteFor(theme),
    side = width < 480 ? 14 : 24,
    cardW = width - side * 2,
    gap = 12;
  const heading = lines(view.title, Math.floor((cardW - 16) / 17), 3);
  const summary = lines(view.summary ?? "", Math.floor((cardW - 14) / 8), 5);
  let y = 62 + heading.length * 37 + summary.length * 20;
  const layout = view.blocks
    .map((block, i) => {
      const child = card(block, cardW, theme, frame, i);
      const markup = `<g transform="translate(${side} ${y})">${child.markup}</g>`;
      y += child.height + gap;
      return markup;
    })
    .join("");
  const markup = `<path d="M0 0H${width}V${y + side}H0Z" fill="${palette.paper}"/>
<path d="M0 0h${width}v7H0Z" fill="${palette.ridge}"/>
<text x="${side}" y="36" fill="${palette.dark}" font-family="sans-serif" font-size="12" letter-spacing="2" font-weight="700">REGARDLESS / FIELD DESK</text>
${heading.map((line, i) => `<text x="${side}" y="${73 + i * 37}" font-family="serif" font-size="33" fill="${palette.dark}">${esc(line)}</text>`).join("")}
${summary.map((line, i) => `<text x="${side}" y="${64 + heading.length * 37 + i * 20}" font-family="sans-serif" font-size="14" fill="${palette.dark}">${esc(line)}</text>`).join("")}
${layout}`;
  return { height: y + side, markup };
}

/** Provide an explicit lookup only after authenticating the board scope. No external resource lookup. */
export function prepareVisualSelection(input: unknown, defaultTheme?: Theme, readBoard?: () => BoardDisplay | null): VisualFrames {
  const value = object(input);
  const choices = ["component", "view", "fromBoard"].filter((key) => has(value, key));
  if (!choices.length) {
    const { width, ...legacy } = value;
    const normalized = parseServerVisual(legacy);
    const w = readWidth(width, normalized.format === "mp4"),
      h = Math.ceil((w * 360) / 640 / 2) * 2;
    const theme = normalized.theme ?? defaultTheme ?? serverDefaultTheme();
    return { format: normalized.format, width: w, height: h, frameSvg: frame =>
      weatherIllustrationSvg(normalized, frame, theme).replace('width="640" height="360"', `width="${w}" height="${h}"`),
    };
  }
  if (choices.length !== 1) throw new ServerVisualError("Choose one component, view, or board target.");
  object(value, ["format", "theme", "width", "component", "view", "fromBoard"]);
  const format = renderFormats.find((entry) => entry === value.format);
  if (!format) throw new ServerVisualError("Choose svg, png, gif or mp4.");
  const width = readWidth(value.width, format === "mp4");
  const theme = value.theme !== undefined ? parseTheme(value.theme) : (defaultTheme ?? serverDefaultTheme());
  let block: Block | undefined, view: BoardDisplay | undefined;
  if (has(value, "component")) block = parseBoardBlock(value.component);
  else if (has(value, "view")) view = parseBoardDisplay(value.view);
  else {
    const { blockIndex } = object(value.fromBoard, ["blockIndex"]);
    if (blockIndex !== undefined && (!Number.isInteger(blockIndex) || typeof blockIndex !== "number" || blockIndex < 0 || blockIndex >= 6))
      throw new ServerVisualError("Choose a valid zero-based board block index.");
    const display = readBoard?.();
    if (!display) throw new ServerVisualError("No rendered content is available on that board.", 404);
    if (typeof blockIndex === "number") {
      block = display.blocks[blockIndex];
      if (!block) throw new ServerVisualError("There is no block at that index.", 404);
    } else view = display;
  }
  if (!block && !view) throw new ServerVisualError("Choose a visual component or view.");
  const draw = (frame: number) => (block ? card(block, width, theme, frame, 0) : boardPicture(view!, width, theme, frame));
  const initial = draw(0);
  const height = format === "mp4" ? Math.ceil(initial.height / 2) * 2 : initial.height;
  const label = block?.heading ?? view!.title;
  return { format, width, height, frameSvg: frame =>
    wrap(width, height, theme, label, frame === 0 ? initial.markup : draw(frame).markup),
  };
}
function readWidth(input: unknown, mp4: boolean) {
  const width = input ?? 640;
  if (typeof width !== "number" || !Number.isInteger(width) || width < 320 || width > 960 || (mp4 && width % 2 !== 0))
    throw new ServerVisualError("Width must be 320–960 pixels; MP4 needs an even width.");
  return width;
}
