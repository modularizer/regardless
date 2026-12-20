import { forecastPrecipitation } from "./home-precipitation.js";
/** Soft, ungridded forecast fields. Connect adjacent samples only; never paint across a missing revision. */
import { homePrecipInk } from "./icon-style.js";
import { leadGradient, leadOpacity } from "./forecast-grid.js";
const svg = (tag, attrs) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
let sequence = 0;

const temperature = [
  [-18, "#605cc2"],
  [0, "#6ea6e8"],
  [12, "#6fb8b1"],
  [20, "#d8c184"],
  [30, "#ed8e63"],
  [43, "#e65a60"],
];
export function temperatureInk(value) {
  const index = temperature.findIndex(([degrees]) => value <= degrees);
  if (index <= 0) return temperature[index < 0 ? temperature.length - 1 : 0][1];
  const [lo, a] = temperature[index - 1],
    [hi, b] = temperature[index];
  const ratio = (value - lo) / (hi - lo);
  if (ratio === 1) return b;
  const channel = (i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - ratio) + parseInt(b.slice(i, i + 2), 16) * ratio);
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)})`;
}
export function fieldRuns(slots, value) {
  const runs = [];
  let current = null;
  for (const [column, entry] of slots.entries()) {
    const amount = value(entry?.day);
    if (!Number.isFinite(amount)) {
      current = null;
      continue;
    }
    if (!current) {
      current = [];
      runs.push(current);
    }
    current.push({ column, amount });
  }
  return runs;
}
const readings = {
  temperature: (day) => day?.high,
  precip: (day) => day?.precipitationMm,
  wind: (day) => day?.recap?.gustKmh ?? day?.recap?.windKmh,
  cloud: (day) => day?.recap?.meanCloudPercent,
};
const describe = {
  temperature: (amount) => ({ color: temperatureInk(amount), alpha: 0.43 }),
  precip: (amount) => ({ color: homePrecipInk.rain.mark, alpha: clamp(Math.sqrt(amount / 12)) * 0.64 }),
  wind: (amount) => ({ color: "#b1dcca", alpha: clamp(amount / 75) ** 1.38 * 0.73 }),
  cloud: (amount) => ({ color: "#d4e0f3", alpha: clamp(amount / 100) * 0.3 }),
};
function brush(kind, left, right, y, phase) {
  const mid = (left + right) / 2,
    bow = Math.sin(phase * 1.6),
    width = right - left;
  if (kind === "wind")
    return [0, 1, 2]
      .map((i) => `M${left} ${y + i * 3 - 4}Q${mid - width * 0.05} ${y + bow * 6 + i * 3 - 5} ${right} ${y + i * 3 + bow * 2 - 4}`)
      .join("");
  const top = kind === "precip" ? 3 : kind === "cloud" ? 4 : 22;
  const base = kind === "temperature" ? 17 : 7;
  return `M${left} ${y}Q${left + width * 0.07} ${y - top} ${mid} ${y - top + bow * 1.7}T${right} ${y - 1}Q${right - width * 0.1} ${y + base} ${mid} ${y + base - bow * 2}T${left} ${y}Z`;
}
export function paintForecastFields(host, matrix, horizon, xAt, mode, rowHeight) {
  const kinds =
    mode === "all"
      ? ["temperature", "cloud", "precip", "wind"]
      : mode === "wet"
        ? ["precip", "wind"]
        : mode === "cloud"
          ? ["cloud"]
          : ["temperature"];
  const key = "weatherField" + ++sequence,
    defs = svg("defs", {});
  host.append(defs);
  const layer = svg("g", { class: "weather-fields" });
  const dx = xAt(1, horizon) - xAt(0, horizon);
  for (const kind of kinds) {
    for (const [row, slots] of matrix.entries())
      for (const [index, run] of fieldRuns(slots, readings[kind]).entries()) {
        const vivid = run.some(({ amount }) => describe[kind](amount).alpha > 0.017);
        if (!vivid) continue;
        const g = key + kind + row + "r" + index;
        const xs = run.map(({ column }) => xAt(column, horizon));
        const left = xs[0] - dx * 0.31,
          right = xs.at(-1) + dx * 0.31;
        const grad = svg("linearGradient", { id: g, gradientUnits: "userSpaceOnUse", x1: left, y1: 0, x2: right, y2: 0 });
        const samples = run.map(({ amount }) => describe[kind](amount));
        const stop = (position, color, alpha) => grad.append(svg("stop", { offset: position, "stop-color": color, "stop-opacity": alpha }));
        stop(0, samples[0].color, 0);
        for (const [i, sample] of samples.entries()) stop((xs[i] - left) / (right - left), sample.color, sample.alpha);
        stop(1, samples.at(-1).color, 0);
        defs.append(grad);
        const y = rowHeight * (row + { temperature: 0.56, cloud: 0.27, precip: 0.43, wind: 0.84 }[kind]);
        layer.append(
          svg("path", {
            d: brush(kind, left, right, y, row),
            class: "weather-field-" + kind,
            fill: kind === "wind" ? "none" : `url(#${g})`,
            stroke: kind === "wind" ? `url(#${g})` : "none",
            "stroke-width": 1.0,
            "stroke-linecap": "round",
            "vector-effect": "non-scaling-stroke",
          }),
        );
      }
  }
  host.append(layer);
}

export function fadedForecastInk(host, width, height, rowHeight, plotX, horizon, [targetOffset, daysPerRow]) {
  const id = "leadFade" + ++sequence,
    defs = svg("defs", {}),
    x = plotX(horizon, horizon);
  const { x1, y1, dx, dy } = leadGradient(x, x - plotX(horizon - 1, horizon), rowHeight, daysPerRow, targetOffset);
  const alpha = svg("linearGradient", { id: id + "gradient", gradientUnits: "userSpaceOnUse", x1, y1, x2: x1 + dx, y2: y1 + dy });
  for (const day of [0, 5, 10]) alpha.append(svg("stop", { offset: day / 10, "stop-color": "#fff", "stop-opacity": leadOpacity(day) }));
  const mask = svg("mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width, height, "mask-type": "alpha" });
  mask.append(svg("rect", { width, height, fill: `url(#${id}gradient)` }));
  defs.append(alpha, mask);
  host.append(defs);
  const drawing = svg("g", { class: "weather-lead-ink", mask: `url(#${id})` });
  host.append(drawing);
  return drawing;
}

/** An isopleth of the forecast surface. The samples are cell centers, not rectangles. */
export function atlasContour(values, level, width, rowHeight, wobble = 0.19, smoothPasses = 0) {
  const columns = values[0]?.length ?? 0;
  if (!columns || !values.some((row) => row.some((value) => value > level))) return "";
  const rows = values.length;
  const resolution = 4;
  const n = (columns + 1) * resolution;
  const m = (rows + 1) * resolution;
  const at = (y, x) => values[y - 1]?.[x - 1] ?? 0;
  const sample = (i, j) => {
    const x = i / resolution;
    const y = j / resolution;
    const col = Math.floor(x);
    const row = Math.floor(y);
    const u = x - col;
    const v = y - row;
    const base = (at(row, col) * (1 - u) + at(row, col + 1) * u) * (1 - v) + (at(row + 1, col) * (1 - u) + at(row + 1, col + 1) * u) * v;
    return base + base * (1 - base) * Math.sin(x * 4.08 + Math.cos(y * 2.11)) * Math.sin(y * 3.56 - x * 2.61) * wobble;
  };
  const field = Array.from({ length: m + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => sample(i, j)));
  const threshold = level + 0.000013;
  const graph = new Map();
  const cross = (i, j, horizontal) => {
    const key = [i, j, horizontal ? 1 : 0].join(":");
    if (!graph.has(key)) {
      const start = field[j][i];
      const end = horizontal ? field[j][i + 1] : field[j + 1][i];
      const span = (threshold - start) / (end - start);
      const x = ((i + (horizontal ? span : 0)) / resolution - 0.5) * (width / columns);
      const y = ((j + (horizontal ? 0 : span)) / resolution - 0.5) * rowHeight;
      graph.set(key, { xy: [x, y], next: [] });
    }
    return key;
  };
  const join = (a, b) => {
    graph.get(a).next.push(b);
    graph.get(b).next.push(a);
  };
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < n; i++) {
      const z = [field[j][i], field[j][i + 1], field[j + 1][i + 1], field[j + 1][i]];
      const over = z.map((value) => value > threshold);
      const edges = [
        over[0] !== over[1] ? cross(i, j, true) : null,
        over[1] !== over[2] ? cross(i + 1, j, false) : null,
        over[2] !== over[3] ? cross(i, j + 1, true) : null,
        over[3] !== over[0] ? cross(i, j, false) : null,
      ];
      const found = edges.filter(Boolean);
      if (found.length === 2) join(...found);
      if (found.length === 4) {
        const center = z.reduce((sum, value) => sum + value, 0) * 0.25 > threshold;
        if (center === over[0]) {
          join(found[0], found[1]);
          join(found[2], found[3]);
        } else {
          join(found[0], found[3]);
          join(found[1], found[2]);
        }
      }
    }
  }
  const seen = new Set();
  const paths = [];
  const coord = (point) => point.map((v) => v.toFixed(2)).join(" ");
  const mid = (a, b) => a.map((x, i) => (x + b[i]) / 2);
  for (const seed of graph.keys()) {
    if (seen.has(seed)) continue;
    let points = [];
    let current = seed;
    let previous;
    do {
      const item = graph.get(current);
      points.push(item.xy);
      seen.add(current);
      const next = item.next.find((point) => point !== previous);
      previous = current;
      current = next;
    } while (current && !seen.has(current));
    if (current !== seed || points.length < 3) continue;
    // Smooth a closed ring before drawing it, so narrow tips round off without adding new links.
    for (let pass = 0; pass < smoothPasses; pass++)
      points = points.map((p, i) => mid(p, mid(points.at(i - 1), points[(i + 1) % points.length])));
    let contour = "M" + coord(mid(points.at(-1), points[0]));
    points.forEach((point, i) => {
      contour += "Q" + coord(point) + " " + coord(mid(point, points[(i + 1) % points.length]));
    });
    paths.push(contour + "Z");
  }
  return paths.join("");
}

const atlasCondition = (day) => forecastPrecipitation(day).condition;
const atlasSnow = (day) => { const p = forecastPrecipitation(day); return p.snow || p.ice; };
const atlasRain = (day) => { const p = forecastPrecipitation(day); return p.rain || p.thunder || (!p.snow && !p.ice && day.precipitationMm > 0); };
const atlasIntensity = (day, wet) => (wet ? clamp(0.38 + Math.sqrt(day.precipitationMm ?? 0) / 7) : 0);

export function temperatureBands(matrix) {
  const points = matrix.map((row) =>
    row.map(({ day }) => (Number.isFinite(day?.temperature) ? day.temperature : Number.isFinite(day?.high) ? day.high : null)),
  );
  const values = points.flat().filter(Number.isFinite);
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const step = [0.5, 1, 2, 3, 5, 10, 20, 30].find((value) => span / value <= 5) ?? 40;
  const levels = [];
  for (let t = (Math.floor(min / step) + 1) * step; t < max; t += step) levels.push(t);
  const scale = (value) => (value - min + step) / (span + step * 2);
  return { min, max, levels, scale, samples: points.map((row) => row.map((value) => (value === null ? 0 : scale(value)))) };
}

function paintTemperature(layer, matrix, width, rowHeight) {
  const field = temperatureBands(matrix);
  if (!field) return null;
  const fill = svg("g", { "data-weather-field": "temperature" });
  const lines = svg("g", { "data-temperature-contours": "" });
  const { min, levels, scale, samples } = field;
  for (const [index, value] of [min, ...levels].entries()) {
    const d = atlasContour(samples, index === 0 ? scale(min) * 0.45 : scale(value), width, rowHeight, 0);
    if (!d) continue;
    const hue = temperatureInk(value);
    fill.append(svg("path", { d, fill: hue, "fill-opacity": index === 0 ? 0.22 : 0.14, "fill-rule": "evenodd" }));
    if (index > 0)
      lines.append(
        svg("path", {
          d,
          fill: "none",
          stroke: hue,
          "stroke-opacity": ".84",
          "stroke-width": "1.05",
          "vector-effect": "non-scaling-stroke",
          "data-temperature-c": value,
        }),
      );
  }
  layer.append(fill);
  return lines;
}

/** One contour per weather field and threshold: no per-date glyphs and no vertical offset for rain. */
export function paintHomeAtlas(layer, defs, matrix, width, rowHeight, id) {
  const wash = (color, glow) => {
    const ref = id + "wash" + color.slice(1);
    if (!defs.querySelector("#" + ref)) {
      const gradient = svg("linearGradient", { id: ref, x2: ".86", y2: "1" });
      gradient.append(svg("stop", { "stop-color": glow }), svg("stop", { offset: "1", "stop-color": color }));
      defs.append(gradient);
    }
    return "url(#" + ref + ")";
  };
  const ink = (key, values, bands, texture) => {
    const field = matrix.map((row) => row.map(({ day }) => (day ? clamp(values(day) || 0) : 0)));
    const group = svg("g", { "data-weather-field": key });
    for (const [level, fill, alpha, stroke] of bands) {
      const d = atlasContour(field, level, width, rowHeight);
      if (!d) continue;
      group.append(
        svg("path", {
          d,
          fill,
          "fill-opacity": alpha,
          stroke: stroke ?? "none",
          "stroke-opacity": ".55",
          "stroke-width": ".7",
          "stroke-linejoin": "round",
          "fill-rule": "evenodd",
          "vector-effect": "non-scaling-stroke",
        }),
      );
    }
    if (texture && group.firstElementChild) {
      const d = group.firstElementChild.getAttribute("d");
      const ref = id + key;
      const [w, h, mark, color] = texture;
      const pattern = svg("pattern", { id: ref, width: w, height: h, patternUnits: "userSpaceOnUse" });
      pattern.append(svg("path", { d: mark, fill: "none", stroke: color, "stroke-width": "1.05", "stroke-linecap": "round" }));
      defs.append(pattern);
      group.append(svg("path", { d, fill: "url(#" + ref + ")", "fill-opacity": ".72", "fill-rule": "evenodd" }));
    }
    if (group.firstElementChild) layer.append(group);
  };
  const temperatureContours = paintTemperature(layer, matrix, width, rowHeight);
  ink("sun", (day) => (/^clear$/i.test(atlasCondition(day)) ? 0.89 : /mostlyClear/.test(atlasCondition(day)) ? 0.51 : 0), [
    [0.31, wash("#b9815e", "#ffe3a1"), 0.33],
    [0.63, wash("#db9a57", "#ffe5aa"), 0.55, "#ffe3a8"],
  ]);
  ink(
    "cloud",
    (day) =>
      (day.recap?.meanCloudPercent ??
        day.cloudPercent ??
        (atlasRain(day) || atlasSnow(day) ? 82 : /cloud|fog|overcast/i.test(atlasCondition(day)) ? 66 : 0)) / 100,
    [
      [0.39, wash("#587d96", "#a3b5cb"), 0.3, "#aec4d5"],
      [0.61, wash("#7c98af", "#dbe4e8"), 0.36, "#c0d0dd"],
      [0.81, wash("#a9bbcc", "#eff2ed"), 0.3],
    ],
  );
  ink(
    "rain",
    (day) => atlasIntensity({ precipitationMm: day.rainMm ?? day.precipitationMm }, atlasRain(day)),
    [
      [0.26, wash("#2d624c", "#67a384"), 0.46, homePrecipInk.rain.mark],
      [0.55, wash(homePrecipInk.rain.deep, homePrecipInk.rain.soft), 0.35, homePrecipInk.rain.mark],
    ],
    [22, 25, "M5 3l-3 5m14 4-4 7m9 0-2 3m-15 0-1 2", homePrecipInk.rain.mark],
  );
  ink(
    "snow",
    (day) => atlasIntensity({ precipitationMm: day.snowfallCm }, atlasSnow(day)),
    [
      [0.25, wash(homePrecipInk.snow.deep, homePrecipInk.snow.soft), 0.47, "#e6d9e8"],
      [0.53, wash("#8d7a9c", "#eee0dc"), 0.29, homePrecipInk.snow.mark],
    ],
    [
      29,
      25,
      "M8 2.4v7.2M5.4 4.2l5.2 3.6m-5.2 0 5.2-3.6M7 3.5l1 1.1 1-1.1m-2 5 1-1.1 1 1.1M21 15v5m-1.8-3.8 3.6 2.6m-3.6 0 3.6-2.6",
      homePrecipInk.snow.mark,
    ],
  );
  ink(
    "wind",
    (day) => clamp((Math.max(day.recap?.windKmh ?? day.windKmh ?? 0, (day.recap?.gustKmh ?? day.gustKmh ?? 0) * 0.8) - 13) / 34),
    [
      [0.35, "none", 0, "#91d9bc"],
      [0.6, "none", 0, "#a1dfcf"],
    ],
    [43, 24, "M1 8Q15 2 29 7t11-2M9 22q13-6 26-4", "#8acdb1"],
  );
  ink(
    "lightning",
    (day) => (/thunder/i.test(atlasCondition(day)) ? 0.91 : 0),
    [[0.43, "#bc9fe9", 0.29, "#ead7ff"]],
    [66, 39, "M33 11l-5 8h5l-4 9 9-13h-5l3-4", "#ffeac2"],
  );
  if (temperatureContours?.firstElementChild) layer.append(temperatureContours);
}
