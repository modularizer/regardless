import { temperatureInk } from "./forecast-weather-fields.js";

const ns = "http://www.w3.org/2000/svg";
const finite = Number.isFinite;
const clamp = (n) => Math.max(0, Math.min(1, n));
function node(tag, attrs) {
  const el = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

export function fitsWeatherArtwork(contains, x, y, width, height) {
  // Over-estimate the footprint for highlights and round stroke caps. Never rely on clipping.
  const cols = Math.max(1, Math.ceil(width / 6));
  const rows = Math.max(1, Math.ceil(height / 6));
  for (let i = 0; i <= cols; i++)
    for (let j = 0; j <= rows; j++) if (!contains(x + (i * width) / cols, y + (j * height) / rows)) return false;
  return true;
}

export function fieldProfile(members, x, y, w, h) {
  const samples = members.map((m) => ({
    x: (m.col - x + 0.5) * w,
    y: (m.row - y + 0.5) * h,
    amount: m.amount,
    cloud: m.cloud,
    temperature: m.high ?? m.low,
  }));
  return {
    samples,
    at(a, b, field) {
      let sum = 0,
        count = 0;
      for (const s of samples) {
        if (!finite(s[field])) continue;
        const d = ((a - s.x) / w) ** 2 + ((b - s.y) / h) ** 2;
        // Smooth only within the matching field, never across missing or superseded forecasts.
        const weight = Math.exp(-d * 3.6);
        if (weight < 0.015) continue;
        sum += weight * s[field];
        count += weight;
      }
      return count ? sum / count : null;
    },
  };
}

export const wetDensity = (mm) => (finite(mm) ? clamp(Math.log1p(Math.max(0, mm)) / Math.log(22)) : 0.4);

export function fieldTemperatureWash(region, defs, id, edge, profile, w, h) {
  const temperatures = profile.samples.filter(({ temperature }) => finite(temperature));
  if (!temperatures.length) return;
  const mean = temperatures.reduce((sum, { temperature }) => sum + temperature, 0) / temperatures.length;
  const clip = node("clipPath", { id: id + "-heat-limit" });
  clip.append(node("path", { d: edge, "clip-rule": "evenodd" }));
  defs.append(clip);
  // Limit the temperature paint to the field, not the weather marks: those still fit without clipping.
  const haze = node("g", { "data-field-temperature": "", "clip-path": "url(#" + id + "-heat-limit)" });
  for (const [i, sample] of temperatures.entries()) {
    const light = id + "-heat-" + i;
    const hot = sample.temperature - mean;
    const color = temperatureInk(sample.temperature + Math.max(-4, Math.min(4, hot * 1.25)));
    const gradient = node("radialGradient", { id: light });
    gradient.append(
      node("stop", { offset: 0, "stop-color": color, "stop-opacity": 0.34 }),
      node("stop", { offset: "55%", "stop-color": color, "stop-opacity": 0.24 }),
      node("stop", { offset: "100%", "stop-color": color, "stop-opacity": 0 }),
    );
    defs.append(gradient);
    haze.append(node("ellipse", { cx: sample.x, cy: sample.y, rx: w * 0.82, ry: h * 0.91, fill: "url(#" + light + ")" }));
  }
  region.append(haze);
}
