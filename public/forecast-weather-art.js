import { forecastPrecipitation } from "./home-precipitation.js";
import { homePrecipInk } from "./icon-style.js";
import { blendOutlookEdges, drawDistantGround, drawOutlookClouds, outlookAtmosphere, outlookCloudShapes, outlookLayer, outlookRenderSize, outlookWind, paintOutlookWind } from "./outlook-desktop.js";
import { moonPath } from "./sky.js";
/** Vector artwork used by the static forecast atlas and its replay. */
import { cloudEnvelope, vintageGradient, vintageOpacityStops } from "./forecast-grid.js";
import { fadedForecastInk, paintForecastFields, paintHomeAtlas } from "./forecast-weather-fields.js";
const rowSize = 38,
  rowPlotWidth = 440;
const s = (tag, attrs = {}) => {
  const item = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) item.setAttribute(k, String(v));
  return item;
};
export function bandStrength(episode) {
  if (episode.kind === "thunder") return 0.86;
  if (episode.kind === "sun") return 0.54;
  if (episode.kind === "rain" || episode.kind === "snow") {
    return Number.isFinite(episode.rate)
      ? Math.min(0.97, 0.47 + Math.sqrt(Math.max(0, episode.rate) / 7) * 0.31)
      : episode.peak > 1
        ? 0.9
        : 0.63;
  }
  if (episode.kind === "cloud") return Math.min(1, 0.42 + (episode.peak - 60) / 65);
  const [threshold, span] =
    episode.kind === "wet" ? [0.5, 9] : episode.kind === "wind" ? [72, 45] : episode.kind === "cold" ? [0, 10] : [(85 - 32) / 1.8, 13];
  return Math.min(1, 0.37 + Math.max(0, episode.kind === "cold" ? -episode.peak : episode.peak - threshold) / span);
}
export function swath(columns, rowCount, horizon, mode, project, frameBands, plotX, matrix, lead) {
  const svg = s("svg", {
    viewBox: "0 0 " + rowPlotWidth + " " + rowSize * rowCount,
    class: "weather-swath",
    "aria-hidden": "true",
    preserveAspectRatio: "none",
  });
  const inkLayer = fadedForecastInk(svg, rowPlotWidth, rowSize * rowCount, rowSize, plotX, horizon, lead);
  paintForecastFields(inkLayer, matrix, horizon, plotX, mode, rowSize);
  const sketches =
    mode === "all"
      ? ["heat", "cold", "sun", "wet", "cloud", "rain", "snow", "wind", "thunder"]
      : mode === "wet"
        ? ["wet", "rain", "snow", "wind", "thunder"]
        : [mode];
  for (const kind of sketches) drawWeatherContours(inkLayer, columns, horizon, kind, rowCount * rowSize, project, frameBands, plotX);
  return svg;
}
const palette = {
  cloud: ["#fff1db", "#90b6ce", "#465684"],
  rain: [homePrecipInk.rain.mark, homePrecipInk.rain.soft, homePrecipInk.rain.deep],
  wet: ["#c5e1d1", "#7c9a89", "#3c574c"],
  snow: [homePrecipInk.snow.mark, homePrecipInk.snow.soft, homePrecipInk.snow.deep],
  heat: ["#ffc09b", "#d6715e", "#643450"],
  cold: ["#c6cafa", "#8d91cf", "#454d89"],
  sun: ["#ffe5a5", "#eac37f", "#977040"],
  thunder: ["#fceccd", "#b29ddc", "#3b3155"],
  wind: ["#c0e2cd", "#87b6a7", "#547c78"],
};
const name = (key) => "url(#" + key + ")";
let illustrationId = 0;
function shade(defs, id, tag, attributes, stops) {
  const gradient = s(tag, { id, ...attributes });
  for (const [offset, color, opacity] of stops) {
    gradient.append(s("stop", { offset, "stop-color": color, "stop-opacity": opacity }));
  }
  defs.append(gradient);
  return name(id);
}
function ink(defs, kind) {
  const id = "forecastInk" + ++illustrationId;
  const [light, middle, dark] = palette[kind];
  const vertical = (suffix, stops) => shade(defs, id + suffix, "linearGradient", { x1: 0, y1: 0, x2: 0, y2: 1 }, stops);
  const shapes = {
    id,
    light,
    middle,
    dark,
    wash: vertical("wash", [
      [0, light, 0.45],
      [0.35, middle, 0.49],
      [0.81, dark, 0.32],
      [1, dark, 0],
    ]),
    streak: vertical("streak", [
      [0, light, 0],
      [0.26, middle, 0.49],
      [0.7, light, 0.94],
      [1, light, 0],
    ]),
  };
  if (kind === "cloud") {
    const blur = s("filter", {
      id: id + "mist",
      x: "-20%",
      y: "-30%",
      width: "140%",
      height: "160%",
      "color-interpolation-filters": "sRGB",
    });
    blur.append(
      s("feTurbulence", { type: "fractalNoise", baseFrequency: ".043 .083", numOctaves: 3, seed: 17, result: "grain" }),
      s("feDisplacementMap", { in: "SourceGraphic", in2: "grain", scale: 7.7, xChannelSelector: "R", yChannelSelector: "G" }),
      s("feGaussianBlur", { stdDeviation: 0.57 }),
    );
    defs.append(blur);
    shapes.mist = name(id + "mist");
    shapes.billows = [
      shade(defs, id + "billow", "radialGradient", { cx: ".40", cy: ".27", r: ".68" }, [
        [0, light, 0.98],
        [0.3, light, 0.82],
        [0.56, middle, 0.61],
        [0.8, dark, 0.17],
        [1, dark, 0],
      ]),
      shade(defs, id + "shadow", "radialGradient", { cx: ".52", cy: ".34", r: ".65" }, [
        [0, middle, 0.91],
        [0.36, middle, 0.78],
        [0.63, dark, 0.46],
        [1, dark, 0],
      ]),
    ];
  }
  return shapes;
}
function noise(seed, n) {
  let h = Math.imul(n + 11, 0x9e3779b1) ^ Math.imul(seed + 7, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
function between(shape, x, t) {
  let i = 0;
  while (i + 1 < shape.length && x > shape[i + 1].x) i++;
  const a = shape[i],
    b = shape[i + 1] ?? a;
  const k = b.x === a.x ? 0 : Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
  const at = (p) => p.top + (p.bottom - p.top) * t;
  return at(a) + (at(b) - at(a)) * k;
}
function cloudBank(g, p, shape, seed, strength) {
  const cloud = s("g", { class: "weather-painted-cloud", filter: p.mist, opacity: 0.68 + strength * 0.29 });
  const x0 = shape[0].x - 8,
    x1 = shape.at(-1).x + 9;
  const count = Math.min(62, Math.max(5, Math.ceil((x1 - x0) / 15)));
  const dx = (x1 - x0) / count;
  for (let layer = 0; layer < 3; layer++) {
    for (let i = 0; i < count; i++) {
      const a = noise(seed, i * 13 + layer * 41),
        b = noise(seed, i * 19 + layer * 103);
      const x = x0 + (i + 0.12 + a * 0.86) * dx,
        top = between(shape, x, 0),
        height = between(shape, x, 1) - top;
      const lifts = Math.min(9, Math.max(1, Math.ceil(height / 94))),
        span = height / lifts;
      const depth = [0.75 + b * 0.13, 0.43 + b * 0.22, 0.23 + b * 0.22][layer];
      for (let lift = 0; lift < lifts; lift++) {
        const jitter = noise(seed, i * 27 + layer * 91 + lift * 131);
        cloud.append(
          s("ellipse", {
            cx: x + (lifts > 1 ? (jitter - 0.5) * 13 : 0),
            cy: top + span * (lift + depth),
            rx: 7 + a * 14 + dx * 0.6,
            ry: Math.max(3, span * (0.24 + 0.15 * b) + 2) * (layer === 2 ? 0.73 : 1),
            fill: p.billows[layer === 0 ? 1 : 0],
            opacity: (layer === 2 ? 0.47 + b * 0.27 : 0.62 + b * 0.35) * (lifts > 1 ? 0.52 + jitter * 0.39 : 1),
          }),
        );
      }
    }
  }
  g.append(cloud);
  // A few dry-brush highlights follow the long curl, not the individual samples.
  for (const depth of [0.19, 0.38]) {
    g.append(
      s("path", {
        d: flowLine(shape, depth, 1.2),
        stroke: p.light,
        fill: "none",
        "stroke-width": 0.55,
        "stroke-linecap": "round",
        "vector-effect": "non-scaling-stroke",
        "stroke-dasharray": "15 8 5 4 11 21",
        opacity: 0.28,
      }),
    );
  }
}
function precipitation(g, p, shape, seed, strength, snow) {
  const group = s("g", { class: snow ? "weather-painted-snow" : "weather-painted-rain" });
  const x0 = shape[0].x - 9,
    x1 = shape.at(-1).x + 9;
  const count = Math.min(158, Math.max(6, Math.round((x1 - x0) * (snow ? 0.33 : 0.48) * (strength + 0.6))));
  for (let i = 0; i < count; i++) {
    const a = noise(seed, i * 13),
      b = noise(seed, i * 23 + 2),
      c = noise(seed, i * 31 + 7),
      x = x0 + (x1 - x0) * a;
    const height = between(shape, x, 1) - between(shape, x, 0);
    const stream = 0.65 + 0.35 * Math.sin(x * 0.16 + seed * 0.9);
    const y = between(shape, x, b);
    if (snow) {
      group.append(s("circle", { cx: x, cy: y, r: 0.58 + c * 1.47, fill: p.light, opacity: 0.22 + c * 0.67 }));
    } else {
      const length = Math.min(height + 5, 5 + c * 31 * strength * stream);
      group.append(
        s("path", {
          d: `M${x} ${y - length * 0.48}q-2.1 ${length * 0.49} ${-length * 0.51} ${length}`,
          fill: "none",
          stroke: p.streak,
          "stroke-width": 0.6 + c * 0.7,
          "stroke-linecap": "round",
          opacity: 0.32 + c * 0.48 * stream,
          "vector-effect": "non-scaling-stroke",
        }),
      );
    }
  }
  g.append(group);
}
function flowLine(shape, depth, wiggle = 0, reverse = false) {
  const x0 = shape[0].x - 8,
    x1 = shape.at(-1).x + 8,
    points = [];
  const count = Math.max(3, Math.round((x1 - x0) / 10));
  for (let i = 0; i <= count; i++) {
    const x = x0 + (i / count) * (x1 - x0);
    points.push([x, between(shape, x, depth) + Math.sin(x * 0.074 + depth * 8) * wiggle]);
  }
  if (reverse) points.reverse();
  let d = "M" + points[0].join(" ");
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i],
      [px, py] = points[i - 1],
      mid = (px + x) / 2;
    d += `C${mid} ${py} ${mid} ${y} ${x} ${y}`;
  }
  return d;
}
function contours(g, p, shape, kind, strength) {
  const n = kind === "sun" ? 2 : kind === "wind" ? 3 : 5;
  for (let i = 0; i < n; i++) {
    const depth = kind === "sun" ? 0.22 + 0.24 * i : (i + 1) / (n + 1);
    g.append(
      s("path", {
        d: flowLine(shape, depth, kind === "wind" ? 3.2 : kind === "heat" ? 2.3 : 0.8),
        fill: "none",
        stroke: i % 2 ? p.middle : p.light,
        "stroke-width": i === 0 ? 1.14 : 0.59,
        "vector-effect": "non-scaling-stroke",
        opacity: (i === 0 ? 0.76 : 0.45) * strength,
        "stroke-linecap": "round",
        ...(kind === "wind" && i === 1 ? { "stroke-dasharray": "9 5" } : {}),
      }),
    );
  }
}
function strike(g, p, x, y) {
  const v = s("svg", { x: x - 16, y: y - 12, width: 32, height: 24, viewBox: "-12 -14 24 28", class: "weather-painted-thunder" });
  v.append(
    s("path", {
      d: "M2-11-4-2l5-.3-3 6 5-1L-1 10",
      fill: "none",
      stroke: p.light,
      "stroke-width": 1.4,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
  g.append(v);
}
function weatherEdge(shape) {
  const first = shape[0],
    last = shape.at(-1),
    x0 = first.x - 8,
    x1 = last.x + 8;
  return (
    flowLine(shape, 0) +
    `Q${x1 + 5} ${(last.top + last.bottom) / 2} ${x1} ${last.bottom}` +
    flowLine(shape, 1, 0, true).replace(/^M[^C]+/, "") +
    `Q${x0 - 5} ${(first.top + first.bottom) / 2} ${x0} ${first.top}Z`
  );
}
function paintTrack(svg, defs, p, kind, shape, width, height, index, strength, markThunder) {
  const d = kind === "cloud" ? cloudEnvelope(shape, width, height) : weatherEdge(shape);
  const cut = s("clipPath", { id: p.id + "cut" + index });
  cut.append(s("path", { d }));
  defs.append(cut);
  const fragment = s("g", { class: "weather-illustration", "data-kind": kind });
  const cloud = kind === "cloud",
    fall = ["rain", "snow", "wet"].includes(kind);
  fragment.append(
    s("path", {
      d,
      class: cloud ? "weather-cloud-contour" : "weather-forecast-contour",
      "data-weather": kind,
      fill: p.wash,
      opacity: cloud ? 0.38 : kind === "sun" ? 0.24 : kind === "wind" ? 0.18 : fall ? 0.62 : kind === "thunder" ? 0.52 : strength * 0.86,
    }),
  );
  const inside = s("g", { "clip-path": name(p.id + "cut" + index) });
  if (cloud) cloudBank(inside, p, shape, index + 19, strength);
  else if (fall) precipitation(inside, p, shape, index + 47, strength, kind === "snow");
  else if (kind !== "thunder") contours(inside, p, shape, kind, strength);
  fragment.append(inside);
  if (kind === "thunder" && markThunder) {
    const lead = shape[Math.floor(shape.length / 2)];
    strike(fragment, p, lead.x, (lead.top + lead.bottom) / 2);
  }
  svg.append(fragment);
}
function drawWeatherContours(svg, columns, horizon, mode, plotHeight, project, frameBands, plotX) {
  const defs = s("defs"),
    p = ink(defs, mode);
  svg.append(defs);
  const tracks = [];
  let active = [];
  for (const [index, column] of columns.entries()) {
    const bands = frameBands(column, mode === "wet" || ["rain", "snow", "wind", "thunder"].includes(mode) ? "wet" : mode, horizon).filter(
      (e) => e.kind === mode && project(e.end) > 0 && project(e.start) < plotHeight / rowSize,
    );
    const candidates = bands.map((band) =>
      active.filter((track) => {
        const prev = track.at(-1).band;
        const tolerance = mode === "cloud" ? 0.32 : 1.2;
        return prev.start <= band.end + tolerance && band.start <= prev.end + tolerance;
      }),
    );
    active = bands.map((band, i) => {
      const [matched] = candidates[i],
        unique = candidates[i].length === 1 && candidates.filter((pool) => pool.includes(matched)).length === 1;
      const track = unique ? matched : [];
      if (!unique) tracks.push(track);
      track.push({ x: plotX(index, horizon), band });
      return track;
    });
  }
  const thunderMarks = [];
  for (const [index, track] of tracks.entries()) {
    const shape = track.map(({ x, band }) => {
      const a = Math.max(0, project(band.start)) * rowSize,
        b = Math.min(plotHeight, project(band.end) * rowSize);
      const mid = (a + b) / 2,
        half = Math.max(3, (b - a) / 2);
      return { x, top: mid - half, bottom: mid + half };
    });
    let markThunder = false;
    if (mode === "thunder") {
      const lead = shape[Math.floor(shape.length / 2)],
        y = (lead.top + lead.bottom) / 2;
      markThunder = !thunderMarks.some((m) => Math.abs(m.x - lead.x) < 65 && Math.abs(m.y - y) < 31);
      if (markThunder) thunderMarks.push({ x: lead.x, y });
    }
    paintTrack(
      svg,
      defs,
      p,
      mode,
      shape,
      rowPlotWidth,
      plotHeight,
      index,
      Math.max(...track.map(({ band }) => bandStrength(band))),
      markThunder,
    );
  }
}
/** Home’s continuous field fades by forecast issuance age, not by lead time. */
export function leadAtlas(matrix, { firstAge = 0, daysPerColumn = 1, extraRow = false, daysPerRow = 1 } = {}) {
  const rows = matrix.length,
    height = rowSize * rows;
  const host = s("svg", { viewBox: `0 0 ${rowPlotWidth} ${height}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  const defs = s("defs"),
    id = "leadAtlas" + ++illustrationId;
  const gradient = s("linearGradient", {
    id: id + "gradient",
    gradientUnits: "userSpaceOnUse",
    ...vintageGradient(firstAge, matrix[0]?.length ?? 1, rowPlotWidth, rowSize, daysPerColumn, extraRow, daysPerRow),
  });
  for (const [day, alpha] of vintageOpacityStops)
    gradient.append(s("stop", { offset: day / 10, "stop-color": "#fff", "stop-opacity": alpha }));
  const mask = s("mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: rowPlotWidth, height });
  mask.append(s("rect", { width: rowPlotWidth, height, fill: name(id + "gradient") }));
  defs.append(gradient, mask);
  const layer = s("g", { mask: name(id), class: "weather-illustration weather-atlas" });
  host.append(defs, layer);
  paintHomeAtlas(layer, defs, matrix, rowPlotWidth, rowSize, id);
  return host;
}

const clip01 = (v) => Math.max(0, Math.min(1, v));
const blend = (a, b, t) => a + (b - a) * t;

function outlookKind(condition) {
  if (/snow/i.test(condition ?? "")) return "snow";
  if (/rain|showers|drizzle|thunder|hail|ice|freezing|sleet/i.test(condition ?? "")) return "rain";
  return null;
}

/** The data mapping is across a date's width: midnight on the left, end of day on the right. */
export function outlookHourAt(columnPosition) {
  return Math.min(23, Math.floor(clip01(columnPosition) * 24));
}
export function outlookPrecipitation(day, hours, fraction, daily = forecastPrecipitation(day)) {
  const event = day.stormTiming?.find(({ from, to }) => fraction >= from && fraction < to);
  if (event) {
    if (event.kind === "snow") return "snow";
    if (event.kind === "precipitation") return null;
    return "rain";
  }
  if (day.stormTiming?.length) return null;
  // Hourly precipitation describes the interval ending at the timestamp.
  const ending = hours[outlookHourAt(fraction) + 1];
  if (ending?.snowfallCm > 0) return "snow";
  if (ending?.rainMm > 0) return "rain";
  const code = outlookKind(ending?.condition);
  if (code === "snow" && (ending?.snowfallCm === 0 || (day.snowfallCm === 0 && !daily.snow)))
    return daily.rain && ending?.precipitationMm > 0 ? "rain" : null;
  if (code) return code;
  if (!(ending?.precipitationMm > 0)) return null;
  if (daily.snow === daily.rain) return null;
  return daily.snow ? "snow" : "rain";
}

export function outlookUntimedPrecipitationKinds(day, hours, daily = forecastPrecipitation(day)) {
  const timed = new Set(Array.from({ length: 24 }, (_, hour) => outlookPrecipitation(day, hours, (hour + 0.5) / 24, daily)));
  return [
    ...(daily.snow && !timed.has("snow") ? ["snow"] : []),
    ...((daily.rain || daily.ice || daily.thunder) && !timed.has("rain") ? ["rain"] : []),
  ];
}

export const outlookUntimedPrecipitation = (day, hours) => outlookUntimedPrecipitationKinds(day, hours)[0] ?? null;

const outlookLand = {
  valley: "outlook-valley.webp",
  ocean: "outlook-ocean.webp",
  desert: "outlook-desert.webp",
  plains: "outlook-plains.webp",
  farmland: "outlook-farmland.webp",
};
const outlookGrounds = new Map();
let outlookCloud;
const outlookImage = (file) => Object.assign(new Image(), { src: new URL(file, import.meta.url).href });

/** Separate what falls from the sky from the depth forecast on the ground. */
export function outlookSnowOnGround(day, hours, fraction) {
  const hour = outlookHourAt(fraction);
  const start = hours[hour]?.snowDepthMm, end = hours[hour + 1]?.snowDepthMm;
  if (Number.isFinite(start) && Number.isFinite(end)) return blend(start, end, clip01(fraction * 24 - hour));
  if (Number.isFinite(start)) return start;
  if (!(day.snowAccumulationMm > 0)) return null;
  const snow = day.stormTiming?.filter(({ kind }) => kind === "snow") ?? [];
  const duration = snow.reduce((sum, { from, to }) => sum + to - from, 0);
  if (!duration) return null;
  const elapsed = snow.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, fraction) - from), 0);
  return day.snowAccumulationMm * clip01(elapsed / duration);
}

export function outlookCloudBands(profiles, visible) {
  const runs = [];
  let start = -1;
  for (let x = 0; x <= profiles.length; x++) {
    const p = profiles[x];
    const cloudy = p && visible(x) && outlookCloudCover(p.cover, p.kind);
    if (cloudy && start < 0) start = x;
    if (!cloudy && start >= 0) {
      runs.push([start, x]);
      start = -1;
    }
  }
  return runs;
}

/** Bridge adjacent cloud banks across an unlit gap, without changing weather evidence. */
export function outlookUnlitCloudJoins(profiles, banks, visible) {
  const joins = [];
  for (let i = 1; i < banks.length; i++) {
    const start = banks[i - 1][1], end = banks[i][0];
    if (end <= start) continue;
    let unlit = true;
    for (let x = start; x < end && unlit; x++) {
      const p = profiles[x];
      unlit = visible(x) && p?.knownSky && (p.sunlight ?? 0) <= 0.015 && (p.moon?.brightness ?? 0) <= 0.015;
    }
    if (unlit) joins.push([Math.max(banks[i - 1][0], start - 6), Math.min(banks[i][1], end + 6)]);
  }
  return joins;
}

const imageProfiles = new WeakMap();
function imageProfile(image, snowPlate = false) {
  if (!image.naturalWidth) return null;
  if (imageProfiles.has(image)) return imageProfiles.get(image);
  const plate = document.createElement("canvas");
  const width = (plate.width = image.naturalWidth), height = (plate.height = image.naturalHeight);
  const ctx = plate.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height);
  const first = new Int16Array(width).fill(height), last = new Int16Array(width);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      if (pixels.data[i + 3] >= 145) {
        first[x] = Math.min(y, first[x]);
        last[x] = y;
      }
      if (!snowPlate || !pixels.data[i + 3]) continue;
      const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
      const lightness = (r * 0.21 + g * 0.72 + b * 0.07) / 255;
      // Preserve dark trees and blue river channels while whitening lit ground.
      const river = clip01((b - r - 7) / 27) * clip01((g - 64) / 28);
      const white = blend(0.47, 0.95, clip01(lightness * 2.7)) * (1 - river * 0.64);
      pixels.data[i] = blend(r, 226, white);
      pixels.data[i + 1] = blend(g, 241, white);
      pixels.data[i + 2] = blend(b, 253, white);
    }
  }
  if (snowPlate) ctx.putImageData(pixels, 0, 0);
  const result = { plate, width, height, first, last };
  imageProfiles.set(image, result);
  return result;
}

/** One image transform for the entire landscape. The aspect correction cancels the chart's CSS scaling. */
export function outlookTerrainProjection(left, right, rowHeight, pixelAspect, assetWidth, assetHeight, ridgeFraction = 0.17, bottom = rowHeight * 8, spacious = false) {
  const ratio = (assetHeight / assetWidth) * pixelAspect;
  const horizon = Math.min(rowHeight * (spacious ? 2.65 : 3), bottom * (spacious ? 0.58 : 0.68));
  // Scale uniformly until foreground covers the deepest row, then crop horizontally.
  const width = Math.max(right - left, (bottom + 2 - horizon) / ((1 - ridgeFraction) * ratio));
  const height = width * ratio;
  return { left: right - width, width, height, top: horizon - height * ridgeFraction };
}

function outlookTerrain(ground, depths, cw, rh, aspect, spacious) {
  const asset = imageProfile(ground, true);
  if (!asset) return null;
  const first = depths.findIndex(Boolean) * cw;
  const end = (depths.findLastIndex(Boolean) + 1) * cw;
  if (first < 0 || end <= first) return null;
  const reference = asset.first.slice(Math.floor(asset.width * 0.29), Math.floor(asset.width * 0.43)).sort();
  const ridgeFraction = Math.min(0.55, reference[Math.floor(reference.length / 2)] / asset.height);
  const projection = outlookTerrainProjection(first, end, rh, aspect, asset.width, asset.height, ridgeFraction, Math.max(...depths) * rh, spacious);
  const ridge = Array.from({ length: end }, (_, x) => {
    if (x < first) return undefined;
    const sx = Math.min(asset.width - 1, Math.floor(((x + 0.5 - projection.left) / projection.width) * asset.width));
    return asset.first[sx] < asset.height
      ? projection.top + (asset.first[sx] / asset.height) * projection.height
      : undefined;
  });
  return { asset, projection, ridge };
}

function drawOutlookGround(ground, ctx, terrain, profiles) {
  if (!terrain) return;
  const { asset, projection: { left, top, width, height } } = terrain;
  ctx.save();
  ctx.globalAlpha = 0.56;
  ctx.drawImage(ground, left, top, width, height);
  // Tint the same continuous terrain by snow depth, without adding a separate snow shape.
  for (let x = Math.max(0, Math.ceil(left)); x < left + width; x++) {
    const amount = 0.89 * clip01(Math.sqrt(Math.max(0, profiles[x].snowDepth ?? 0) / 25));
    if (!amount) continue;
    const sx = ((x - left) * asset.width) / width;
    ctx.globalAlpha = amount * 0.56;
    ctx.drawImage(asset.plate, sx, 0, asset.width / width, asset.height, x, top, 1, height);
  }
  ctx.restore();
}

function outlookSceneMask(w, h, depths, cw, rh, spacious = false) {
  const mask = document.createElement("canvas");
  mask.width = w;
  mask.height = h;
  const ctx = mask.getContext("2d");
  const pixels = ctx.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const col = Math.floor(x / cw);
    const depth = depths[col] * rh;
    if (!depth) continue;
    const boundary = Math.min(depth, blend((depths[col - 1] ?? 0) * rh, depth, clip01((x % cw + 0.5) / (cw * (spacious ? 0.42 : 0.28)))));
    for (let y = 0; y < boundary; y++) pixels.data[(y * w + x) * 4 + 3] = 255 * clip01((boundary - y) / (spacious ? 20 : 13));
  }
  ctx.putImageData(pixels, 0, 0);
  return mask;
}

function outlookCloudSlices(cloud, depths, cw, rh, profiles, terrain) {
  const asset = imageProfile(cloud);
  const slices = Array(profiles.length);
  if (!asset) return slices;
  for (const [from, to] of outlookCloudBands(profiles, (x) => depths[Math.floor(x / cw)] > 0)) {
    const width = to - from;
    for (let x = from; x < to; x++) {
      const depth = depths[Math.floor(x / cw)] * rh;
      const horizon = Math.min(depth - 2, terrain?.ridge[x] ?? depth - 2);
      const p = (x - from + 0.5) / width;
      const sourceX = blend(asset.width * 0.04, asset.width * 0.95, p);
      const swell = Math.sin(Math.PI * p);
      const top = Math.max(1, Math.min(24, horizon * 0.16) - swell * Math.min(8, width * 0.17));
      const height = Math.min(Math.max(19, width * 0.54) * (0.76 + swell * 0.24), (horizon - top) * 0.67);
      if (height < 4) continue;
      const edge = clip01(Math.min(x - from + 1, to - x) / Math.min(8, width * 0.25));
      const { kind, cover } = profiles[x];
      slices[x] = {
        sourceX, top, height, horizon,
        base: top + (asset.last[Math.round(sourceX)] / asset.height) * height - 0.8,
        opacity: edge * (kind ? 0.98 : cover > 0.75 ? 0.95 : 0.81),
      };
    }
  }
  return slices;
}

function drawCompactClouds(cloud, ctx, slices) {
  for (let x = 0; x < slices.length; x++) {
    const s = slices[x];
    if (!s) continue;
    ctx.globalAlpha = s.opacity;
    ctx.drawImage(cloud, s.sourceX, 0, 1, cloud.naturalHeight, x, s.top, 1, s.height);
  }
  ctx.globalAlpha = 1;
}

/** The same boundary separates direct sun from cloud in the sky and foreground. */
export function outlookCloudCover(cover, precipitation) {
  return Boolean(precipitation) || cover >= 0.49;
}

/** Clear daylight can light the landscape; clear night, overcast and wet periods cannot. */
export function outlookSunlight(day, fraction, cover, precipitation) {
  if (outlookCloudCover(cover, precipitation)) return 0;
  const sun = day.daylight?.find(({ from, to }) => fraction > from && fraction < to);
  if (!sun) return 0;
  const daylight = Math.sin(Math.PI * (fraction - sun.from) / (sun.to - sun.from));
  return daylight ** 0.65 * clip01((0.72 - cover) / 0.59);
}

/** Use the phase samples for this column's local clock time, not its noon icon. */
export function outlookMoonPhaseAt(samples, fraction) {
  if (!samples?.length) return null;
  const firstAfter = samples.findIndex(([at]) => at > fraction);
  const a = samples[firstAfter < 0 ? samples.length - 1 : Math.max(0, firstAfter - 1)];
  const b = firstAfter < 0 ? a : samples[firstAfter];
  const ratio = a === b || a[0] === b[0] ? 0 : clip01((fraction - a[0]) / (b[0] - a[0]));
  const utc = blend(a[1], b[1], ratio);
  const difference = ((b[2] - a[2] + 540) % 360) - 180;
  const phaseAngleDegrees = (a[2] + ratio * difference + 360) % 360;
  const illuminationFraction = clip01(blend(a[3], b[3], ratio));
  const lastFull = [a[4], b[4]].filter((at) => Number.isFinite(at) && at <= utc).sort((a, b) => b - a)[0];
  return {
    phaseAngleDegrees,
    illuminationFraction,
    daysSinceFullMoon: lastFull === undefined ? null : (utc - lastFull) / 86_400_000,
  };
}

/** Moonlight is available only in darkness while the Moon is above the horizon. */
export function outlookMoonlight(day, fraction, cover, precipitation, night) {
  if (!night || precipitation || cover >= 0.84) return null;
  const window = day.moonlight?.find(({ from, to }) => fraction >= from && fraction < to);
  if (!window) return null;
  const moon = outlookMoonPhaseAt(day.moonPhases, fraction) ?? window;
  if (!(moon.illuminationFraction > 0.015)) return null;
  const clear = clip01((0.84 - cover) / 0.74);
  const brightness = moon.illuminationFraction ** 1.45 * clear ** 1.35;
  return { ...moon, brightness, date: day.date, fraction };
}

/** Sunny intervals stay separate across genuine cloud and nighttime gaps. */
export function outlookSunOpenings(profiles, hasSky, left = 0, right = profiles.length) {
  const openings = [];
  let from = -1, strengthSum = 0;
  const end = Math.min(profiles.length, Math.floor(right));
  for (let x = Math.max(0, Math.ceil(left)); x <= end; x++) {
    const strength = profiles[x]?.sunlight ?? 0;
    if (x < end && strength > 0.18 && hasSky(x)) {
      if (from < 0) from = x;
      strengthSum += strength;
    } else if (from >= 0) {
      if (x - from >= 2) openings.push({ from, to: x, score: strengthSum });
      from = -1;
      strengthSum = 0;
    }
  }
  return openings;
}

function strongestSunOpening(openings) {
  return openings.reduce((best, opening) => (!best || opening.score > best.score + 1e-6 ? opening : best), null);
}

/** Only the strongest visible opening contains the solar disc. */
export function outlookSunOpening(profiles, hasSky, left = 0, right = profiles.length) {
  return strongestSunOpening(outlookSunOpenings(profiles, hasSky, left, right));
}

/** Every visible, known night opening gets either a real beam or a soft filler cloud. */
export function outlookNightLighting(profiles, visible, hasSky, left = 0, right = profiles.length) {
  const candidates = profiles.map(({ night, moon, cover, kind }) => ({
    sunlight: night && moon?.brightness > 0.015 && !outlookCloudCover(cover, kind) ? .21 + moon.brightness * .78 : 0,
  }));
  const openings = outlookSunOpenings(candidates, (x) => visible(x) && hasSky(x), left, right);
  const lit = new Uint8Array(profiles.length);
  for (const { from, to } of openings) lit.fill(1, from, to);
  const cloud = [];
  let from = -1;
  for (let x = 0; x <= profiles.length; x++) {
    const p = profiles[x];
    const fill = p?.night && p.knownSky && visible(x) && !lit[x] && !outlookCloudCover(p.cover, p.kind);
    if (fill && from < 0) from = x;
    else if (!fill && from >= 0) {
      cloud.push([from, x]);
      from = -1;
    }
  }
  return { openings, lit, cloud };
}

/** Foreground particles are between the viewer and the terrain, not behind the ridge. */
export function outlookPrecipitationSpan(base, horizon, depth, ridge, foreground) {
  if (!foreground) return horizon > base ? { from: base, to: horizon } : null;
  if (!Number.isFinite(ridge) || depth - ridge < 5) return null;
  const from = Math.max(base, ridge - 8);
  return depth - 1 > from ? { from, to: depth - 1 } : null;
}

/** Clear daylight changes the sky palette, independently of the drawn rays or terrain. */
export function outlookSkyColor(warmth, shade, daylight, clearDaylight) {
  const blue = clip01(clearDaylight) * 0.90;
  return [
    blend((44 + warmth * 102 + shade) * blend(0.46, 1, daylight), 109 + shade * 0.18, blue),
    blend((79 + warmth * 62 + shade) * blend(0.53, 1, daylight), 180 + shade * 0.18, blue),
    blend((118 + warmth * 2 + shade * 0.82) * blend(0.66, 1, daylight), 244 + shade * 0.18, blue),
  ];
}

function paintSunFlare(ctx, x, y, radius, aspect) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius * aspect);
  // The little flares surround the disc. Only the long landscape beams point down.
  ctx.beginPath();
  ctx.rect(-3.3, -3.65, 6.6, 7.15);
  ctx.clip();
  const corona = ctx.createRadialGradient(0, 0, 0.7, 0, 0, 2.45);
  corona.addColorStop(0, "rgba(255,237,178,0.73)");
  corona.addColorStop(0.48, "rgba(255,222,148,0.36)");
  corona.addColorStop(1, "rgba(255,215,135,0)");
  ctx.fillStyle = corona;
  ctx.fillRect(-2.45, -2.45, 4.90, 4.90);
  for (const [angle, length, width] of [
    [-0.32, 2.28, 0.27], [0.12, 2.55, 0.25], [0.66, 2.72, 0.30],
    [1.41, 2.31, 0.24], [2.31, 2.55, 0.27], [2.97, 2.51, 0.25], [3.44, 2.18, 0.24],
    [-2.37, 2.90, 0.30], [-1.52, 3.00, 0.28], [-0.82, 2.67, 0.26],
  ]) {
    ctx.save();
    ctx.rotate(angle);
    const taper = ctx.createLinearGradient(0.92, 0, length, 0);
    taper.addColorStop(0, "rgba(255,243,194,0.86)");
    taper.addColorStop(0.42, "rgba(255,228,161,0.82)");
    taper.addColorStop(1, "rgba(255,217,140,0)");
    ctx.beginPath();
    ctx.moveTo(0.91, -width);
    ctx.quadraticCurveTo((length + 1) * 0.5, -width * 0.48, length, 0);
    ctx.quadraticCurveTo((length + 1) * 0.5, width * 0.48, 0.91, width);
    ctx.closePath();
    ctx.fillStyle = taper;
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** Paint one atmosphere in the unissued triangle, aligned horizontally to the latest forecast hours. */
export function latestWeatherScene(stack, rows, hourlyByDate, impossible, biome = "valley") {
  const count = stack.length;
  const depths = stack.map((_, col) => {
    let height = 0;
    while (height < rows && impossible(col, height)) height++;
    return height;
  });
  if (depths.filter(Boolean).length < 2) return null;
  const hoursByCol = stack.map(({ date }, col) => {
    const hours = [];
    if (depths[col]) {
      const day = hourlyByDate?.get(date);
      for (const reading of day ?? []) {
        const hour = Number(reading.time?.slice(11, 13));
        if (Number.isInteger(hour) && hour >= 0 && hour < 24) hours[hour] = reading;
      }
      const midnight = hourlyByDate
        ?.get(new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10))
        ?.find((reading) => reading.time?.endsWith("T00:00"));
      if (midnight) hours[24] = midnight;
    }
    return hours;
  });
  const hasWeather = stack.some((day, col) => depths[col] && (hoursByCol[col].some(Boolean) || day.stormTiming?.length || day.condition));
  const canvas = document.createElement("canvas");
  canvas.className = "latest-outlook-scene";
  canvas.dataset.landscape = Object.hasOwn(outlookLand, biome) ? biome : "valley";
  canvas.setAttribute("aria-hidden", "true");
  const cw = 56;
  const rh = 39;
  const w = cw * count;
  const h = rh * rows;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (!hasWeather) {
    // Draw the same terrain plate and projection without any meteorology.
    const look = canvas.dataset.landscape;
    if (!outlookGrounds.has(look)) outlookGrounds.set(look, outlookImage(outlookLand[look]));
    const ground = outlookGrounds.get(look);
    canvas.dataset.terrainOnly = "";
    const redraw = () => {
      if (!canvas.isConnected || !ground.naturalWidth) return;
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const viewport = canvas.closest(".home-day-track") ?? canvas.closest(".home-history-track");
      const spacious = (viewport?.clientWidth ?? bounds.width) >= 700;
      const size = outlookRenderSize(bounds.width, bounds.height, devicePixelRatio);
      canvas.width = size.width;
      canvas.height = size.height;
      ctx.setTransform(size.width / w, 0, 0, size.height / h, 0, 0);
      const aspect = (bounds.width / w) / (bounds.height / h);
      const terrain = outlookTerrain(ground, depths, cw, rh, aspect, spacious);
      if (!terrain) return;
      ctx.globalAlpha = .56;
      const { left, top, width, height } = terrain.projection;
      ctx.drawImage(ground, left, top, width, height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(outlookSceneMask(w, h, depths, cw, rh, spacious), 0, 0);
      ctx.globalCompositeOperation = "source-over";
      blendOutlookEdges(ctx, w, h, bounds, viewport?.getBoundingClientRect(), spacious);
      canvas.dataset.terrain = "ready";
    };
    requestAnimationFrame(redraw);
    if (!ground.complete) ground.addEventListener("load", redraw, { once: true });
    return canvas;
  }

  const conditions = stack.map(forecastPrecipitation);
  const untimed = stack.map((day, col) => depths[col] ? outlookUntimedPrecipitationKinds(day, hoursByCol[col], conditions[col]) : []);
  canvas.dataset.untimedWeather = untimed.flatMap((kinds, i) => kinds.map(kind => stack[i].date + ":" + kind)).join(" ");
  const pixels = ctx.createImageData(w, h);
  const rgba = pixels.data;
  const softSkyPixels = ctx.createImageData(w, h);
  const softRgba = softSkyPixels.data;
  const cloudCover = (code) => {
    if (/clear/i.test(code ?? "")) return /mostly/i.test(code) ? 0.22 : 0.1;
    if (/partly/i.test(code ?? "")) return 0.48;
    if (/night/i.test(code ?? "")) return 0.1;
    if (!code) return 0.18;
    return /overcast|fog/i.test(code) ? 0.91 : 0.82;
  };
  function sample(x) {
    const col = Math.max(0, Math.min(count - 1, Math.floor(x / cw)));
    const fraction = clip01(x / cw - col);
    const day = stack[col],
      hours = hoursByCol[col];
    const hour = outlookHourAt(fraction);
    const now = hours[hour], next = hours[hour + 1];
    const temp = now?.temperature ?? day.high;
    const kind = outlookPrecipitation(day, hours, fraction, conditions[col]);
    const code = now?.condition ?? conditions[col].condition;
    const baseCover = Number.isFinite(now?.cloudPercent) ? clip01(now.cloudPercent / 100) : cloudCover(code);
    const cover = kind ? 0.94 : untimed[col].length ? Math.max(0.54, baseCover) : !Number.isFinite(now?.cloudPercent) && /partly/i.test(code ?? "") ? baseCover + Math.sin(x * 0.15 + 0.5) * 0.11 : baseCover;
    const night = /night/i.test(code ?? "") ||
      (Array.isArray(day.daylight) && !day.daylight.some(({ from, to }) => fraction >= from && fraction < to));
    const hasSkyData = Boolean(code) || Number.isFinite(now?.cloudPercent);
    const sunlight = hasSkyData && !night ? outlookSunlight(day, fraction, cover, kind) : 0;
    const moon = hasSkyData && !outlookCloudCover(cover, kind) ? outlookMoonlight(day, fraction, cover, kind, night) : null;
    const warmth = clip01(((Number.isFinite(temp) ? temp : 4) + 4) / 31) * (1 - cover * 0.58) * (night ? 0.32 : 1);
    const amount = kind === "snow" ? next?.snowfallCm : next?.rainMm ?? next?.precipitationMm;
    const strength = kind ? clip01(Math.sqrt(Math.max(0, amount ?? 0.45)) / 2) : 0;
    return { cover, moon, sunlight, warmth, kind, strength, knownSky: hasSkyData, snowDepth: outlookSnowOnGround(day, hours, fraction), night, wind: outlookWind(now) };
  }
  const profiles = Array.from({ length: w }, (_, x) => sample(x + 0.5));
  canvas.dataset.timedWeather = [...new Set(profiles.flatMap((p, x) => {
    const col = Math.floor(x / cw);
    return p.kind && depths[col] ? [stack[col].date + ":" + p.kind] : [];
  }))].join(" ");
  const shimmer = (n) => (Math.imul(n, 1103515245) >>> 16) / 65536;
  for (let x = 0; x < w; x++) {
    const col = Math.floor(x / cw),
      depth = depths[col] * rh;
    if (!depth) continue;
    let haze = 0, warm = 0, day = 0, clear = 0, weight = 0;
    for (let dx = -16; dx <= 16; dx += 2) {
      const p = profiles[Math.max(0, Math.min(w - 1, x + dx))];
      const k = 18 - Math.abs(dx);
      haze += p.cover * k;
      warm += p.warmth * k;
      if (!p.night) day += k;
      clear += p.sunlight * k;
      weight += k;
    }
    haze /= weight;
    warm /= weight;
    const daylight = day / weight, clearDaylight = clear / weight;
    const base = outlookSkyColor(warm, 0, daylight, clearDaylight);
    const brighter = outlookSkyColor(warm, 1, daylight, clearDaylight);
    const mist = outlookAtmosphere(warm, haze, daylight, clearDaylight);
    const shadeScale = brighter.map((value, channel) => value - base[channel]);
    for (let y = 0; y < depth; y++) {
      const t = y / h;
      const i = (y * w + x) * 4;
      const folds =
        Math.sin(x * 0.033 + y * 0.058) * 0.29 +
        Math.sin(x * 0.079 - y * 0.083) * 0.11 +
        Math.cos(y * 0.16 + Math.sin(x * 0.021) * 2.4) * 0.08;
      // Color washes and shadowed cloud folds run across dates without tiled boundaries.
      const clouds = clip01((folds * 0.73 + Math.sin(t * 4.7 - 0.1) * 0.44 + haze - 0.65) * 1.38);
      const grain = (shimmer(x * 317 + y * 193) - 0.5) * 3;
      const snowLight = 4;
      const distantLight = Math.exp(-((t - (0.17 + (x / w) * 0.55)) ** 2) / 0.017) * (5 + warm * 24);
      const shade = clouds * (38 + snowLight) + grain - t * 16 + distantLight;
      rgba[i] = base[0] + shadeScale[0] * shade;
      rgba[i + 1] = base[1] + shadeScale[1] * shade;
      rgba[i + 2] = base[2] + shadeScale[2] * shade;
      // Feather toward the forecasting diagonal; leave the button and its original icon untouched.
      const edge = Math.min(1, (depth - y) / 7);
      rgba[i + 3] = blend(197, 204, daylight) * edge;
      const detail = clip01(clouds * 0.67 + distantLight / 55);
      softRgba[i] = mist[0] + 24 * detail;
      softRgba[i + 1] = mist[1] + 25 * detail;
      softRgba[i + 2] = mist[2] + 18 * detail;
      softRgba[i + 3] = (mist[3] + 14 * detail) * edge;
    }
  }
  const weatherRandom = (value) => {
    let bits = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
    bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b);
    return ((bits ^ (bits >>> 16)) >>> 0) / 4294967296;
  };
  function drawWeather(slices, terrain, foreground, spacious) {
    const spans = slices.map((slice, x) => slice && outlookPrecipitationSpan(
      slice.base, slice.horizon, depths[Math.floor(x / cw)] * rh, terrain?.ridge[x], foreground,
    ));
    // Drop curtains and flakes are clipped to the same X band as the timed forecast.
    const bands = [];
    for (let x = 0; x < w; x++) {
      const kind = spans[x] ? profiles[x].kind : null;
      if (!kind) continue;
      const last = bands.at(-1);
      if (last?.kind === kind && last.end === x) last.end = x + 1;
      else bands.push({ kind, start: x, end: x + 1 });
    }
    ctx.save();
    ctx.lineCap = "round";
    ctx.globalAlpha = spacious ? (foreground ? 0.32 : 0.60) : 1;
    for (const { kind, start, end } of bands) {
      const snowy = kind === "snow";
      const ink = (snowy ? homePrecipInk.snow : homePrecipInk.rain).rgb;
      const width = end - start;
      ctx.save();
      // A sparse one-hour band remains narrow, even when the streaks are bright.
      ctx.beginPath();
      ctx.rect(start, 0, width, h);
      ctx.clip();
      for (let x = start; x < end; x += 1) {
        const { from, to } = spans[x];
        const envelope = width < 6 ? 0.85 : clip01(Math.min(x - start + 1, end - x) / 5);
        const strength = profiles[x].strength;
        if (to <= from) continue;
        const glow = ctx.createLinearGradient(0, from, 0, to);
        const alpha = envelope * (foreground ? 0.019 + strength * 0.06 : 0.045 + strength * 0.11);
        glow.addColorStop(0, "rgba(" + ink + "," + (foreground ? 0 : alpha) + ")");
        glow.addColorStop(0.22, "rgba(" + ink + "," + alpha + ")");
        glow.addColorStop(0.78, "rgba(" + ink + "," + alpha * 0.77 + ")");
        glow.addColorStop(1, "rgba(" + ink + ",0)");
        ctx.fillStyle = glow;
        ctx.fillRect(x, from, 1, to - from);
      }
      for (let x = start + 0.6; x < end; x += width < 6 ? 1.5 : foreground ? 3.8 : 3) {
        const { from, to } = spans[Math.floor(x)];
        if (to - from < 4) continue;
        const edge = width < 6 ? 0.82 : clip01(Math.min(x - start + 0.5, end - x) / Math.min(8, width * 0.26));
        const strength = profiles[Math.floor(x)].strength;
        for (let i = 0; i < (snowy ? 10 : 8); i++) {
          const hash = Math.floor(x * 29 + i * 673 + (foreground ? 813 : 0));
          if (weatherRandom(hash * 19) > 0.13 + strength * 0.80) continue;
          const y = blend(from + 0.5, to, i === 0 ? 0.05 : weatherRandom(hash * 23));
          const length = snowy ? 3 : (foreground ? 10 : 7) + 11 * weatherRandom(hash * 7);
          const px = spacious ? Math.min(end - 0.18, x + weatherRandom(hash * 31) * 2.2) : x;
          const endX = snowy ? px : Math.max(start + 0.35, px - 1 - weatherRandom(hash) * 1.9);
          const bottom = Math.min(to, spans[Math.floor(endX)]?.to ?? to);
          if (y >= bottom - 0.75) continue;
          ctx.beginPath();
          if (snowy) {
            const radius = spacious ? 0.30 + weatherRandom(hash * 3) * 0.46 : 0.76 + weatherRandom(hash * 3) * 0.95;
            ctx.fillStyle = "rgba(" + ink + "," + ((0.41 + weatherRandom(hash * 5) * 0.37) * edge) + ")";
            ctx.arc(px, y, radius, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const opacity = (0.23 + weatherRandom(hash * 5) * 0.42) * edge;
            ctx.strokeStyle = "rgba(" + ink + "," + opacity + ")";
            ctx.lineWidth = 0.63 + weatherRandom(hash * 13) * 0.7;
            ctx.moveTo(px, y);
            ctx.lineTo(endX, Math.min(bottom, y + length));
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }
  // A day-level wash conveys precipitation without assigning it an hour or a start/stop.
  function drawUntimedWeather(spacious) {
    ctx.save();
    if (spacious) ctx.globalAlpha = 0.46;
    for (let col = 0; col < untimed.length; col++) for (const kind of untimed[col]) {
      const snow = kind === "snow";
      const pigment = (snow ? homePrecipInk.snow : homePrecipInk.rain).rgb;
      const depth = depths[col] * rh;
      const reported = snow ? stack[col].snowfallCm : stack[col].rainMm;
      const density = Number.isFinite(reported) ? clip01(Math.sqrt(Math.max(0, reported)) / (snow ? 2.5 : 3.5)) : 0.16;
      const left = col * cw;
      const top = Math.min(20, depth * 0.28);
      const wash = ctx.createLinearGradient(0, top, 0, depth);
      wash.addColorStop(0, `rgba(${pigment},.0)`);
      wash.addColorStop(0.48, `rgba(${pigment},.19)`);
      wash.addColorStop(1, `rgba(${pigment},.04)`);
      ctx.fillStyle = wash;
      ctx.fillRect(left, top, cw, depth - top);
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = `rgba(${pigment},.31)`;
      ctx.fillStyle = `rgba(${pigment},.42)`;
      for (let i = 0; i < Math.ceil(depth * (0.04 + density * 0.17)); i++) {
        const key = (i + 1) * 363 + col * 97;
        const x = left + 4 + weatherRandom(key) * (cw - 8);
        const y = top + 4 + weatherRandom(key * 9) * Math.max(0, depth - top - 9);
        ctx.beginPath();
        if (snow) {
          ctx.arc(x, y, 0.85, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.moveTo(x, y);
          ctx.lineTo(x - 1.5, y + 5.2);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  function drawSun(terrain, pixelAspect, rect, spacious) {
    canvas.dataset.sunlitPatches = "0";
    const frame = (canvas.closest(".home-day-track") ?? canvas.closest(".home-history-track"))?.getBoundingClientRect() ?? rect;
    const xFrom = ((frame.left - rect.left) * w) / rect.width;
    const xTo = ((frame.right - rect.left) * w) / rect.width;
    const skyAt = (x) => Math.min(terrain?.ridge[x] ?? Infinity, depths[Math.floor(x / cw)] * rh);
    const openings = outlookSunOpenings(profiles, (x) => skyAt(x) >= 20, xFrom, xTo);
    const main = strongestSunOpening(openings);
    canvas.dataset.sunBeams = String(openings.length);
    if (!main) return null;
    const center = (main.from + main.to) / 2;
    const sky = skyAt(Math.floor(center));
    const light = profiles[Math.floor(center)].sunlight;
    const radius = Math.min(9, (main.to - main.from) * 0.21, sky * 0.14);
    const y = Math.max(radius * pixelAspect + 2, Math.min(sky * 0.55, (spacious ? 35 : 30) - light * 12));
    const startY = y + radius * pixelAspect * 0.68;
    for (const { from, to } of openings) {
      const span = to - from;
      const apex = (from + to) / 2;
      const beamDepth = Math.max(0, Math.min(98, skyAt(Math.floor(apex)) - startY + 6));
      const strength = profiles[Math.floor(apex)].sunlight;
      ctx.save();
      ctx.beginPath();
      ctx.rect(from, startY, span, beamDepth);
      ctx.clip();
      for (let dy = 0; dy < beamDepth; dy++) {
        const t = dy / beamDepth;
        const mid = apex - span * t * 0.08;
        const half = Math.max(0.6, (0.12 + t * 0.42) * span);
        const amount = (spacious ? 0.08 + 0.20 * strength : 0.19 + 0.34 * strength) * Math.sin(Math.PI * Math.min(0.94, t * 0.90 + 0.10)) * (1 - t * 0.40);
        const ray = ctx.createLinearGradient(mid - half, 0, mid + half, 0);
        ray.addColorStop(0, "rgba(255,219,142,0)");
        ray.addColorStop(0.30, `rgba(255,219,142,${amount * 0.51})`);
        ray.addColorStop(0.53, `rgba(255,233,168,${amount})`);
        ray.addColorStop(0.73, `rgba(255,219,142,${amount * 0.47})`);
        ray.addColorStop(1, "rgba(255,219,142,0)");
        ctx.fillStyle = ray;
        ctx.fillRect(mid - half, startY + dy, half * 2, 1);
      }
      ctx.restore();
    }
    if (radius >= 1.1) {
      paintSunFlare(ctx, center, y, radius, pixelAspect);
      ctx.beginPath();
      ctx.ellipse(center, y, radius, radius * pixelAspect, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#fff2bb";
      ctx.fill();
      canvas.dataset.sunlitPatches = "1";
    }
    return startY;
  }
  function drawMoon(terrain, aspect, spacious, openings) {
    canvas.dataset.visibleMoons = "0";
    canvas.dataset.moonBeams = String(openings.length);
    delete canvas.dataset.moonDate;
    delete canvas.dataset.moonIllumination;
    const main = strongestSunOpening(openings);
    if (!main) return;
    const skyAt = (x) => Math.min(terrain?.ridge[x] ?? Infinity, depths[Math.floor(x / cw)] * rh);
    const shape = ({ from, to }) => {
      const span = to - from, center = from + span / 2;
      const at = Math.floor(center), sky = skyAt(at);
      const radius = Math.min(8.5, Math.max(3.4, span * 0.28), sky * 0.17);
      const y = Math.max(radius * aspect + 1, Math.min(sky * 0.46, spacious ? 34 : 29));
      return { span, center, moon: profiles[at].moon, sky, radius, y };
    };
    // Give every clear, moonlit opening its own white light, with one disc for the whole scene.
    for (const opening of openings) {
      const { span, center, moon, sky, radius, y } = shape(opening);
      const start = opening === main ? y + radius * aspect * 0.60 : y;
      const reach = Math.max(0, Math.min(90, sky + 8 - start));
      ctx.save();
      ctx.beginPath();
      ctx.rect(opening.from, start, span, reach);
      ctx.clip();
      for (let dy = 0; dy < reach; dy++) {
        const t = dy / reach;
        const half = span * (0.20 + t * 0.32);
        const strength = moon.brightness * (spacious ? 0.27 : 0.42) * Math.sin(Math.PI * t ** 0.67);
        const haze = ctx.createLinearGradient(center - half, 0, center + half, 0);
        haze.addColorStop(0, "rgba(247,249,255,0)");
        haze.addColorStop(0.5, `rgba(247,249,255,${strength})`);
        haze.addColorStop(1, "rgba(247,249,255,0)");
        ctx.fillStyle = haze;
        ctx.fillRect(center - half, start + dy, half * 2, 1);
      }
      ctx.restore();
    }
    const { center, moon, radius, y } = shape(main);
    ctx.save();
    ctx.translate(center, y);
    ctx.scale(radius / 10, radius * aspect / 10);
    ctx.translate(-12, -12);
    ctx.beginPath();
    ctx.arc(12, 12, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#1d2a41";
    ctx.fill();
    ctx.globalAlpha = 0.54 + 0.46 * clip01((0.70 - profiles[Math.floor(center)].cover) / 0.60);
    ctx.fillStyle = "#f6f7ff";
    ctx.fill(new Path2D(moonPath(moon)));
    ctx.restore();
    canvas.dataset.visibleMoons = "1";
    canvas.dataset.moonDate = moon.date;
    canvas.dataset.moonIllumination = String(moon.illuminationFraction);
  }
  const look = canvas.dataset.landscape;
  if (!outlookGrounds.has(look)) outlookGrounds.set(look, outlookImage(outlookLand[look]));
  const outlookGround = outlookGrounds.get(look);
  outlookCloud ??= outlookImage("outlook-storm-cloud.webp");
  const compactMask = outlookSceneMask(w, h, depths, cw, rh);
  const desktopMask = outlookSceneMask(w, h, depths, cw, rh, true);
  const sky = outlookLayer(w, h);
  sky.getContext("2d").putImageData(pixels, 0, 0);
  const softSky = outlookLayer(w, h);
  softSky.getContext("2d").putImageData(softSkyPixels, 0, 0);
  const redraw = () => {
    if (!canvas.isConnected) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const viewport = canvas.closest(".home-day-track") ?? canvas.closest(".home-history-track");
    const spacious = (viewport?.clientWidth ?? rect.width) >= 700;
    canvas.dataset.outlookTone = spacious ? "wide" : "compact";
    const size = outlookRenderSize(rect.width, rect.height, devicePixelRatio);
    canvas.width = size.width;
    canvas.height = size.height;
    const sx = canvas.width / w, sy = canvas.height / h;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(spacious ? softSky : sky, 0, 0);
    const pixelAspect = (rect.width / w) / (rect.height / h);
    const terrain = outlookTerrain(outlookGround, depths, cw, rh, pixelAspect, spacious);
    const visibleSky = (x) => depths[Math.floor(x / cw)] > 0;
    const banks = outlookCloudBands(profiles, visibleSky);
    const frame = viewport?.getBoundingClientRect() ?? rect;
    const xFrom = (frame.left - rect.left) * w / rect.width;
    const xTo = (frame.right - rect.left) * w / rect.width;
    const nightLighting = outlookNightLighting(profiles, visibleSky,
      (x) => Math.min(terrain?.ridge[x] ?? Infinity, depths[Math.floor(x / cw)] * rh) >= 20, xFrom, xTo);
    const litProfiles = profiles.map((sample, x) => sample.moon && !nightLighting.lit[x] ? { ...sample, moon: null } : sample);
    const joins = outlookUnlitCloudJoins(profiles, banks, visibleSky)
      .filter(([from, to]) => !profiles.slice(from, to).some((sample) => sample.night));
    const asset = imageProfile(outlookCloud);
    const { slices, clouds } = spacious
      ? outlookCloudShapes(asset, banks, depths, cw, rh, profiles, terrain, pixelAspect)
      : { slices: outlookCloudSlices(outlookCloud, depths, cw, rh, profiles, terrain) };
    const bridges = outlookCloudShapes(asset, joins, depths, cw, rh, profiles, terrain, pixelAspect).clouds;
    canvas.dataset.cloudJoins = String(joins.length);
    const nightClouds = outlookCloudShapes(asset, nightLighting.cloud, depths, cw, rh, profiles, terrain, pixelAspect).clouds;
    canvas.dataset.nightCloudBands = String(nightLighting.cloud.length);
    const lightFloor = drawSun(terrain, pixelAspect, rect, spacious);
    drawMoon(terrain, pixelAspect, spacious, nightLighting.openings);
    drawWeather(slices, terrain, false, spacious);
    if (bridges.length)
      drawOutlookClouds(outlookCloud, ctx, bridges.map(cloud => ({ ...cloud, alpha: cloud.alpha * 0.57 })));
    if (nightClouds.length) drawOutlookClouds(outlookCloud, ctx, nightClouds.map(cloud => ({ ...cloud, alpha: cloud.alpha * 0.76 })));
    if (clouds) drawOutlookClouds(outlookCloud, ctx, clouds);
    else drawCompactClouds(outlookCloud, ctx, slices);
    if (spacious) drawDistantGround(outlookGround, ctx, terrain, litProfiles, w, h, sx, sy);
    else drawOutlookGround(outlookGround, ctx, terrain, profiles);
    if (terrain && !spacious) {
      const bottom = terrain.projection.top + terrain.projection.height;
      // Continue the same night gaps through the foreground, rather than leaving unlit blue stripes.
      for (let x = 0; x < w; x++) {
        const ridge = terrain.ridge[x];
        if (ridge === undefined || ridge >= bottom) continue;
        const night = Number(profiles[x].night) * 0.5 +
          Number(profiles[x - 3]?.night ?? false) * 0.25 +
          Number(profiles[x + 3]?.night ?? false) * 0.25;
        if (!night) continue;
        ctx.fillStyle = `rgba(11,25,53,${night * 0.47})`;
        ctx.fillRect(x, ridge, 1, bottom - ridge);
      }
      ctx.globalCompositeOperation = "screen";
      for (let x = 0; x < w; x++) {
        const sunlight = (
          profiles[x].sunlight * 5 +
          (profiles[x - 3]?.sunlight ?? 0) * 2 +
          (profiles[x + 3]?.sunlight ?? 0) * 2 +
          (profiles[x - 6]?.sunlight ?? 0) +
          (profiles[x + 6]?.sunlight ?? 0)
        ) / 11;
        const ridge = terrain.ridge[x];
        if (ridge === undefined || ridge >= bottom) continue;
        const from = Math.max(ridge, lightFloor ?? ridge);
        if (sunlight && from < bottom) {
          ctx.fillStyle = `rgba(255,198,104,${sunlight * 0.26})`;
          ctx.fillRect(x, from, 1, bottom - from);
        }
        const moonlight = (
          (litProfiles[x].moon?.brightness ?? 0) * 4 +
          (litProfiles[x - 3]?.moon?.brightness ?? 0) * 2 +
          (litProfiles[x + 3]?.moon?.brightness ?? 0) * 2
        ) / 8;
        if (litProfiles[x].moon && moonlight > 0) {
          ctx.fillStyle = `rgba(247,249,255,${moonlight * 0.31})`;
          ctx.fillRect(x, ridge, 1, bottom - ridge);
        }
      }
      ctx.globalCompositeOperation = "source-over";
    }
    if (terrain) drawWeather(slices, terrain, true, spacious);
    drawUntimedWeather(spacious);
    canvas.dataset.windMarks = String(paintOutlookWind(ctx, profiles, depths, cw, rh, terrain, spacious));
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(spacious ? desktopMask : compactMask, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    blendOutlookEdges(ctx, w, h, rect, viewport?.getBoundingClientRect(), spacious);
    if (outlookGround.naturalWidth) canvas.dataset.terrain = "ready";
    if (outlookCloud.naturalWidth) canvas.dataset.clouds = "ready";
  };
  requestAnimationFrame(redraw);
  for (const image of [outlookGround, outlookCloud])
    if (!image.complete)
      image.addEventListener(
        "load",
        () => {
          if (canvas.isConnected) redraw();
        },
        { once: true },
      );
  return canvas;
}
