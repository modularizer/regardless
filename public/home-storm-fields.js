import { forecastPrecipitation } from "./home-precipitation.js";
import { vintageGradient, vintageOpacityStops } from "./forecast-grid.js";
import { atlasContour } from "./forecast-weather-fields.js";
import { weatherIconLabels, weatherIconPaths } from "./weather-icon.js";
import { homePrecipInk, iconPalettes } from "./icon-style.js";
import { fieldProfile, fieldTemperatureWash, fitsWeatherArtwork, wetDensity } from "./home-field-appearance.js";
export { fitsWeatherArtwork } from "./home-field-appearance.js";

const ns = "http://www.w3.org/2000/svg";
const key = (col, row) => row + ":" + col;
const finite = Number.isFinite;

const skyFamilies = new Map([
  ["clear", "sun"],
  ["mostlyClear", "sun"],
  ["partlyCloudy", "mixed"],
  ["overcast", "cloud"],
  ["night", "night"],
  ["partlyCloudyNight", "nightCloud"],
]);

function fieldReading(day) {
  const c = forecastPrecipitation(day).condition;
  const hazard = day?.hazard ?? day?.recap?.hazard;
  const kind = /thunder|hail/i.test(c)
    ? "thunder"
    : /^(snow|heavySnow|snowShowers|snowGrains)$/i.test(c)
      ? "snow"
      : /^(rain|heavyRain|drizzle|showers)$/i.test(c)
        ? "rain"
        : /^(freezingDrizzle|freezingRain|sleet)$/i.test(c)
          ? "ice"
          : /fog/i.test(c)
            ? "fog"
            : (skyFamilies.get(c) ?? (hazard ? "cloud" : null));
  if (!kind || (!hazard && !Object.hasOwn(weatherIconLabels, c))) return null;
  return {
    kind,
    icon: kind + (hazard ? ":" + hazard : ""),
    amount: kind === "snow" ? day.snowfallCm ?? null
      : kind === "rain" ? day.rainMm ?? day.precipitationMm ?? day.recap?.precipitationMm ?? null
      : day.precipitationMm ?? day.recap?.precipitationMm ?? null,
    high: day.high ?? day.temperature,
    low: day.low,
    cloud: day.recap?.meanCloudPercent ?? day.cloudPercent,
  };
}

/** Connected icon regions include corners; daily forecasts from one issue often run along a diagonal. */
export function weatherFieldGroups(matrix, eligible, visible = () => true, { joinRows = true } = {}) {
  const open = new Map();
  matrix.forEach((cells, row) =>
    cells.forEach(({ day }, col) => {
      if (!eligible(col, row)) return;
      const reading = fieldReading(day);
      if (reading) open.set(key(col, row), { ...reading, row, col });
    }),
  );
  const groups = [];
  for (const [id, first] of open) {
    open.delete(id);
    const members = [first];
    for (const m of members)
      for (let dr = joinRows ? -1 : 0; dr <= (joinRows ? 1 : 0); dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const nextKey = key(m.col + dc, m.row + dr);
          const next = open.get(nextKey);
          if (next?.icon === first.icon) {
            members.push(next);
            open.delete(nextKey);
          }
        }
    if (members.length >= 2) groups.push({ kind: first.kind, members, anchor: members.find((m) => visible(m.col)) ?? first });
  }
  return groups;
}

function node(tag, attrs) {
  const el = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

const natural = iconPalettes.natural;
const palettes = {
  fog: { light: "#627b88", deep: "#40556d", edge: "#bfd4de" },
  ice: { light: "#556988", deep: "#3d476f", edge: "#b3c6ee", core: "#7289b7", mark: "#bed1ff" },
  thunder: { light: "#4d678b", deep: "#3d365c", edge: "#e5c78b", core: "#766294", mark: "#ead097" },
  rain: { light: "#507b6a", deep: homePrecipInk.rain.deep, edge: "#87bd9e", core: homePrecipInk.rain.soft, mark: homePrecipInk.rain.mark },
  snow: { light: "#817590", deep: homePrecipInk.snow.deep, edge: "#c7b8cd", core: homePrecipInk.snow.soft, mark: homePrecipInk.snow.mark },
  cloud: { light: "#556879", deep: "#384c60", edge: "#b2cad7" },
  mixed: { light: "#586a80", deep: "#394f66", edge: "#b4c8dd" },
  sun: { light: "#796240", deep: "#4c4540", edge: natural.sun },
  night: { light: "#424e72", deep: "#25334f", edge: "#aab9e3" },
  nightCloud: { light: "#475a79", deep: "#303d56", edge: "#aab9e3" },
};

/** Lift the field artwork independently of the card text, while keeping age monotonic. */
export const fieldArtOpacity = (freshness) => .36 + .64 * Math.max(0, Math.min(1, freshness));

let fitContext;

function fieldScene(id, kind, edge, ink, width, height, profile, seedX, seedY, count, displayLeft, displayRight, clearsCards) {
  let seed = Math.imul(seedX + 79, 39133) ^ Math.imul(seedY + 23, 26171);
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const scene = node("g", { "data-field-texture": kind });
  fitContext ??= document.createElement("canvas").getContext("2d");
  if (!fitContext || typeof Path2D !== "function") return scene;
  const contour = new Path2D(edge);
  const inside = (x, y) => x >= displayLeft && x <= displayRight && fitContext.isPointInPath(contour, x, y, "evenodd");
  const fits = (x, y, w, h) => clearsCards(x, y, w, h) && fitsWeatherArtwork(inside, x, y, w, h);
  const wet = kind === "rain" || kind === "snow" || kind === "thunder" || kind === "ice";
  const placed = [];
  // Scatter candidates across the entire shape, not around individual cells.
  const candidates = Array.from({ length: Math.min(480, 130 + count * 33) }, (_, i) => {
    const x = ((0.45 * i + random() * 0.2) % 1) * width;
    const y = ((0.618 * i + random() * 0.22) % 1) * height;
    return { x, y, cloud: profile.at(x, y, "cloud"), amount: wet ? profile.at(x, y, "amount") : null };
  });
  const clearance = ({ x, y }) => (placed.length ? Math.min(...placed.map((m) => Math.hypot(x - m.x, (y - m.y) * 1.12))) : 0);
  function place(hw, hh, spread, preferred, shadeCloud = false) {
    let best,
      score = -Infinity;
    for (const p of candidates) {
      const spacing = clearance(p);
      if (placed.length && spacing < spread) continue;
      if (!fits(p.x - hw, p.y - hh, hw * 2, hh * 2)) continue;
      const cover = shadeCloud ? p.cloud : null;
      const value = (placed.length ? spacing * 0.65 : 0) - Math.hypot(p.x - preferred[0], p.y - preferred[1]) * 0.58 + (cover ?? 0) * 0.43;
      if (value > score) {
        best = p;
        score = value;
      }
    }
    if (best) placed.push(best);
    return best;
  }

  if (kind === "mixed" || kind === "sun" || kind === "night" || kind === "nightCloud") {
    const sunny = kind === "mixed" || kind === "sun";
    const sky = place(17, 17, 34, [width * 0.32, height * 0.31]);
    if (sky && sunny) {
      const { x, y } = sky;
      const light = node("g", { opacity: 0.96, "stroke-linecap": "round", "data-composed-mark": "sun" });
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        light.append(
          node("line", {
            x1: x + Math.cos(a) * 11,
            y1: y + Math.sin(a) * 11,
            x2: x + Math.cos(a) * 14,
            y2: y + Math.sin(a) * 14,
            stroke: natural.sun,
            "stroke-width": 1.6,
          }),
        );
      }
      light.append(node("circle", { cx: x, cy: y, r: 8.5, fill: "#ffda77", stroke: "#ac8036", "stroke-width": 1.1 }));
      scene.append(light);
    } else if (sky)
      scene.append(
        node("path", {
          d: weatherIconPaths.moon,
          transform: `translate(${sky.x - 21} ${sky.y - 17})`,
          fill: "#c6dcf4",
          opacity: 0.94,
          "data-composed-mark": "moon",
        }),
      );
  }

  if (kind !== "sun" && kind !== "night") {
    const shade = node("linearGradient", { id: id + "-cloud-fill", x2: "33%", y2: "100%" });
    shade.append(node("stop", { offset: 0, "stop-color": "#f3faff" }), node("stop", { offset: 1, "stop-color": natural.cloud }));
    const defs = node("defs", {});
    defs.append(shade);
    scene.append(defs);
    const cloudiness = profile.samples.map(({ cloud }) => cloud).filter(finite);
    const cover = cloudiness.length ? cloudiness.reduce((sum, v) => sum + v, 0) / cloudiness.length / 100 : 0.62;
    const n = Math.min(wet ? 7 : 9, Math.max(2, Math.ceil(count * (0.19 + cover * 0.85)) + 1));
    for (let i = 0; i < n; i++) {
      const lean = [width * (0.44 + Math.sin(i * 2.4 + 1) * 0.18), height * ((i + 0.62) / n)];
      let s = (i === 0 ? 1.98 : 0.87 + random() * 0.8) * (wet ? 0.86 : 1);
      let land;
      for (; s >= 0.75 && !land; s *= 0.84) {
        land = place(23 * s + 3, 15 * s + 3, 24 + s * 9, lean, true);
        if (land) break;
      }
      if (!land) continue;
      const bank = node("g", {
        transform: `translate(${land.x} ${land.y}) scale(${s}) translate(-22 -20)`,
        opacity: (wet ? 0.86 : 0.98) * (0.66 + (land.cloud ?? cover * 100) * 0.0034),
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
        "data-composed-mark": "cloud",
      });
      bank.append(
        node("path", { d: weatherIconPaths.cloudBack, fill: "#b5cad8", stroke: natural.ink, "stroke-width": 0.84 }),
        node("path", { d: weatherIconPaths.cloudFront, fill: "url(#" + id + "-cloud-fill)", stroke: natural.ink, "stroke-width": 0.88 }),
        node("path", { d: weatherIconPaths.cloudHighlight, fill: "none", stroke: "#fff", "stroke-width": 0.82 }),
      );
      scene.append(bank);
    }
  }
  if (wet || kind === "night") {
    const n = Math.min(230, count * (wet ? 24 : 5));
    const dots = [];
    for (const p of candidates) {
      if (dots.length >= n) break;
      const amount = p.amount;
      const density = wetDensity(amount);
      if (wet && random() > 0.16 + density * 0.84) continue;
      const s = 0.48 + random() * (0.62 + density * 0.56);
      const diagonal = 0.75 + random() * 1.5;
      const length = kind === "rain" || kind === "thunder" ? 4 + s * (4.8 + Math.sqrt(amount ?? 3)) : 3 * s;
      const r = kind === "rain" ? s + 1.5 : kind === "thunder" ? 5 : length + 1.5;
      if (dots.some((other) => Math.hypot(other.x - p.x, other.y - p.y) < (wet ? 15 - density * 7 : 9))) continue;
      if (!fits(p.x - r - diagonal, p.y - r, 2 * r + diagonal, r + length + 2)) continue;
      dots.push(p);
      const shade = 0.71 + random() * 0.28;
      if (kind === "thunder" && s > 1.24)
        scene.append(
          node("path", {
            d: "M0 -5l-3 5H0l-1 5 5-7H1l2-3Z",
            transform: `translate(${p.x} ${p.y + 3})`,
            fill: ink,
            "fill-opacity": shade,
            "data-composed-mark": "thunder",
          }),
        );
      else if (kind === "rain" || kind === "thunder")
        scene.append(
          node("path", {
            d: `M${p.x} ${p.y}l${-diagonal} ${length}`,
            fill: "none",
            stroke: ink,
            "stroke-linecap": "round",
            "stroke-width": s * 1.46,
            "stroke-opacity": shade,
            "data-composed-mark": "rain",
          }),
        );
      else if ((kind === "snow" || kind === "ice") && s > 0.83)
        scene.append(
          node("path", {
            d: weatherIconPaths.snowflake,
            transform: `translate(${p.x} ${p.y}) rotate(${Math.floor(random() * 25 - 12)}) scale(${s})`,
            fill: "none",
            stroke: ink,
            "stroke-width": 0.8,
            "stroke-linecap": "round",
            "stroke-opacity": shade,
            "data-composed-mark": "snow",
          }),
        );
      else
        scene.append(
          node("circle", {
            cx: p.x,
            cy: p.y,
            r: s,
            fill: ink,
            "fill-opacity": shade * 0.92,
            "data-composed-mark": "speck",
          }),
        );
    }
  }
  return scene;
}

let fieldPaintId = 0;
const cellWidth = 100;
const cellHeight = 64;

export function protectLatestWeather(layer, content, cols, rows, latest) {
  if (!latest) return [];
  const boxes = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++)
      if (latest(col, row)) boxes.push({ x: col * cellWidth, y: row * cellHeight, width: cellWidth, height: cellHeight });
  if (!boxes.length) return boxes;
  const bounds = { x: 0, y: 0, width: cols * cellWidth, height: rows * cellHeight };
  const id = "latest-weather-cutout-" + ++fieldPaintId;
  const mask = node("mask", { id, maskUnits: "userSpaceOnUse", ...bounds });
  mask.append(node("rect", { ...bounds, fill: "white" }), ...boxes.map((box) => node("rect", { ...box, fill: "black" })));
  const defs = node("defs", {});
  defs.append(mask);
  layer.prepend(defs);
  content.setAttribute("mask", "url(#" + id + ")");
  return boxes;
}

export function drawWeatherFields(groups, cols, rows, opacityAt, visible = () => true, outline = false, latest, vintage, clipRows = false) {
  const w = cellWidth;
  const h = cellHeight;
  const layer = node("svg", {
    class: "revision-storm-fields",
    "aria-hidden": "true",
    focusable: "false",
    viewBox: `0 0 ${cols * w} ${rows * h}`,
    preserveAspectRatio: "none",
  });
  const defs = node("defs", {});
  const paint = node("g", {});
  layer.append(defs, paint);
  if (vintage) {
    const id = "weather-field-vintage-" + ++fieldPaintId;
    const gradient = node("linearGradient", {
      id: id + "-gradient",
      gradientUnits: "userSpaceOnUse",
      ...vintageGradient(vintage.firstAge, cols, cols * w, h, vintage.daysPerColumn, vintage.extraRow, vintage.daysPerRow),
    });
    for (const [day, alpha] of vintageOpacityStops)
      gradient.append(node("stop", { offset: day / 10, "stop-color": "white", "stop-opacity": fieldArtOpacity(alpha) }));
    const bounds = { x: 0, y: 0, width: cols * w, height: rows * h };
    const mask = node("mask", { id, maskUnits: "userSpaceOnUse", ...bounds });
    mask.append(node("rect", { ...bounds, fill: "url(#" + id + "-gradient)" }));
    defs.append(gradient, mask);
    const aged = node("g", { mask: "url(#" + id + ")" });
    layer.append(aged);
    aged.append(paint);
  }
  const cards = protectLatestWeather(layer, paint, cols, rows, latest);
  const onScreen = Array.from({ length: cols }, (_, i) => i).filter(visible);
  const left = (onScreen[0] ?? cols) * w;
  const right = ((onScreen.at(-1) ?? -1) + 1) * w;
  for (const { kind, members } of groups) {
    const x = Math.min(...members.map(({ col }) => col));
    const y = Math.min(...members.map(({ row }) => row));
    const width = Math.max(...members.map(({ col }) => col)) - x + 1;
    const height = Math.max(...members.map(({ row }) => row)) - y + 1;
    const mask = Array.from({ length: height }, () => Array(width).fill(0));
    const intensity = mask.map((row) => [...row]);
    let freshness = 0;
    const profile = fieldProfile(members, x, y, w, h);
    for (const m of members) {
      mask[m.row - y][m.col - x] = 1;
      intensity[m.row - y][m.col - x] = Math.min(1, Math.sqrt((m.amount ?? 0) / 24));
      freshness += opacityAt(m.col, m.row) / members.length;
    }
    const edge = atlasContour(mask, 0.46, width * w, h, 0.08, 2);
    const inner = atlasContour(intensity, 0.62, width * w, h, 0.06, 2);
    const colors = palettes[kind];
    if (outline) {
      paint.append(
        node("path", {
          d: edge,
          transform: `translate(${x * w} ${y * h})`,
          fill: "none",
          stroke: colors.edge,
          "stroke-opacity": 0.31,
          "stroke-width": 1.05,
          "vector-effect": "non-scaling-stroke",
          "data-shared-field-outline": kind,
        }),
      );
      continue;
    }
    const id = "weather-field-fill-" + ++fieldPaintId;
    const fill = node("linearGradient", { id, x1: "3%", y1: "0%", x2: "82%", y2: "100%" });
    fill.append(node("stop", { offset: "0%", "stop-color": colors.light }), node("stop", { offset: "100%", "stop-color": colors.deep }));
    defs.append(fill);
    const region = node("g", {
      "data-weather-field": kind,
      "data-field-size": members.length,
      transform: `translate(${x * w} ${y * h})`,
      opacity: vintage ? 1 : fieldArtOpacity(freshness),
    });
    if (clipRows) {
      // The contour has a soft shoulder that can extend beyond its samples.
      // A year is a separate time series: even that shoulder stays in its row.
      const clip = node("clipPath", { id: id + "-row" });
      clip.append(node("rect", { x: -w, y: 1, width: (width + 2) * w, height: h - 2 }));
      defs.append(clip);
      region.setAttribute("clip-path", "url(#" + id + "-row)");
      region.setAttribute("data-field-year-row", String(y));
    }
    region.append(
      node("path", {
        d: edge,
        fill: "url(#" + id + ")",
        "fill-opacity": 0.98,
        stroke: colors.edge,
        "stroke-opacity": 0.24,
        "stroke-width": 0.85,
        "stroke-linejoin": "round",
        "fill-rule": "evenodd",
        "vector-effect": "non-scaling-stroke",
      }),
    );
    if (inner)
      region.append(
        node("path", {
          d: inner,
          fill: colors.core,
          "fill-opacity": 0.33,
          "fill-rule": "evenodd",
          "vector-effect": "non-scaling-stroke",
        }),
      );
    fieldTemperatureWash(region, defs, id, edge, profile, w, h);
    region.append(
      fieldScene(
        id,
        kind,
        edge,
        colors.mark ?? colors.edge,
        width * w,
        height * h,
        profile,
        x,
        y,
        members.length,
        left - x * w,
        right - x * w,
        // Keep entire weather marks clear of the same cutouts used for the painted layers.
        (px, py, pw, ph) =>
          !cards.some((box) => {
            const ax = px + x * w;
            const ay = py + y * h;
            return ax < box.x + box.width && ax + pw > box.x && ay < box.y + box.height && ay + ph > box.y;
          }),
      ),
    );
    paint.append(region);
  }
  return layer;
}

export function attachWeatherFields(
  ribbon,
  matrix,
  { eligible, archived, visible, opacityAt, vintage, latest, latestTints, registerGroups, joinRows = true },
) {
  const roles = new Map();
  const groups = weatherFieldGroups(matrix, (col, row) => eligible(col, row) || archived(col, row), visible, { joinRows });
  const solid = [],
    faded = [],
    mixed = [];
  for (const { kind, members } of groups) {
    const current = [],
      past = [];
    for (const m of members) {
      const role = archived(m.col, m.row);
      (role ? past : current).push(m);
      if (latest?.(m.col, m.row)) latestTints?.set(key(m.col, m.row), { kind, ...palettes[kind] });
      roles.set(key(m.col, m.row), role === "trace" || role === "void" ? role : role ? "stale-group" : "member");
    }
    if (current.length) solid.push({ kind, members: current });
    if (past.length) faded.push({ kind, members: past });
    if (current.length && past.length) mixed.push({ kind, members });
  }
  registerGroups?.(solid, faded);
  const draw = (list, outline) => drawWeatherFields(list, matrix[0].length, matrix.length, opacityAt, visible, outline, latest, vintage, !joinRows);
  if (faded.length) {
    const layer = draw(faded);
    layer.setAttribute("data-archived-weather-fields", "");
    layer.setAttribute("opacity", "0.69");
    ribbon.append(layer);
  }
  if (solid.length) ribbon.append(draw(solid));
  if (mixed.length) ribbon.append(draw(mixed, true));
  return roles;
}
