/** Replay is a target-time diagram: every texture is clipped to its own forecast interval. */
export const replayRowHeight = (step) => (step === 24 ? 42 : 38);
export function replayInterval(band, project, rows, rowHeight) {
  const start = Math.max(0, project(band.start));
  const end = Math.min(rows, project(band.end));
  if (end <= start) return null;
  return { top: start * rowHeight, height: (end - start) * rowHeight };
}
export function sharedCloudHours(clouds, precipitation) {
  return clouds.filter((c) => precipitation.some((p) => p.start < c.end && p.end > c.start));
}
/** Do not pin the view to a lingering shower after the main measured storm changes. */
export function replayFocus(lead, continuations, strength) {
  const candidate = continuations.length === 1 ? continuations[0] : null;
  if (!candidate || !lead) return lead ?? candidate;
  if (lead.kind === "wet" && candidate.kind !== "wet" && !Number.isFinite(candidate.rate)) return lead;
  return strength(candidate) + 0.08 >= strength(lead) ? candidate : lead;
}
const shades = {
  rain: ["#b6edfc", "#60bee7", "#344fb4"],
  wet: ["#c4e4f0", "#73b3df", "#36578e"],
  snow: ["#f0f6ff", "#b5d8ff", "#5078b4"],
  cloud: ["#e5ecf1", "#7e99b2", "#394d74"],
  heat: ["#ffd3a0", "#ef9561", "#9e4257"],
  cold: ["#e3f1ff", "#98b9f4", "#6164ba"],
  sun: ["#fff1ad", "#edc276", "#9d7749"],
  wind: ["#c8f2e5", "#66b5ab", "#2e6277"],
  thunder: ["#fff1d3", "#b5a4ef", "#60589d"],
};
const W = 360,
  H = 96;
let artId = 0;
function node(tag, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function noise(seed, i) {
  let n = Math.imul(i + 11, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}
const contour =
  "M8 47C28 28 48 24 76 25C120 19 134 8 176 13C223 16 228 5 271 14C313 21 334 33 351 50C328 58 316 74 286 77C231 79 214 92 180 85C142 79 111 91 75 77C49 67 19 67 8 47Z";
function gradient(defs, id, stops, vertical = false) {
  const grad = node("linearGradient", { id, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 });
  for (const [offset, color, alpha] of stops) grad.append(node("stop", { offset, "stop-color": color, "stop-opacity": alpha }));
  defs.append(grad);
  return `url(#${id})`;
}
function paintPrecipitation(g, id, light, mid, isSnow) {
  // Strokes, not an illustration perched below a cloud. Same Y means the same target time.
  const ink = node("g", { class: isSnow ? "replay-snow" : "replay-rain" });
  for (let i = 0; i < (isSnow ? 100 : 133); i++) {
    const x = 9 + noise(15, i * 7) * 345,
      y = 5 + noise(5, i * 13) * 93,
      p = noise(23, i * 19);
    const length = 20 + p * 40;
    ink.append(
      isSnow
        ? node("circle", { cx: x, cy: y, r: 0.76 + p * 1.9, fill: light, opacity: 0.36 + p * 0.56 })
        : node("path", {
            d: `M${x} ${y - length}q${-p * 5} ${length * 0.54} ${-9 - p * 8} ${length}`,
            fill: "none",
            stroke: p > 0.55 ? `url(#${id}stroke)` : mid,
            "stroke-width": 0.64 + p * 1.16,
            "vector-effect": "non-scaling-stroke",
            opacity: 0.22 + p * 0.74,
          }),
    );
  }
  g.append(ink);
}
function paintFlow(g, kind, ink) {
  const count = kind === "wind" ? 9 : kind === "cloud" ? 14 : 7;
  for (let i = 0; i < count; i++) {
    const y = 15 + (i * 62) / (count - 1);
    const sway = 6 + noise(4, i * 17) * 11;
    g.append(
      node("path", {
        d: `M-5 ${y + 10}C71 ${y + sway} 92 ${y - sway} 155 ${y - 2}S243 ${y - sway} 290 ${y - 1}S341 ${y + 10} 369 ${y - 9}`,
        fill: "none",
        stroke: ink,
        "stroke-width": kind === "cloud" ? 2 + noise(14, i) * 7 : 1 + noise(14, i) * 0.55,
        "vector-effect": "non-scaling-stroke",
        opacity: kind === "cloud" ? 0.26 : 0.62,
      }),
    );
  }
}
export function replayArt(kind) {
  const paint = shades[kind] ?? shades.cloud;
  const [light, mid, dark] = paint,
    id = "replayPigment" + ++artId;
  const svg = node("svg", {
    viewBox: `0 0 ${W} ${H}`,
    preserveAspectRatio: "none",
    class: "weather-band-art weather-replay-ink",
    "aria-hidden": "true",
  });
  const defs = node("defs", {}),
    clip = node("clipPath", { id: id + "clip" });
  const silhouette = kind === "cloud" ? "M35 0H325Q332 49 318 96H47Q29 55 35 0Z" : contour;
  clip.append(node("path", { d: silhouette }));
  defs.append(clip);
  svg.append(defs);
  const wash = gradient(defs, id + "wash", [
    [0, mid, 0],
    [0.18, mid, 0.75],
    [0.5, light, 0.81],
    [0.84, mid, 0.71],
    [1, dark, 0],
  ]);
  const shade = gradient(
    defs,
    id + "shade",
    [
      [0, dark, 0.09],
      [0.38, dark, 0.62],
      [1, mid, 0],
    ],
    true,
  );
  gradient(
    defs,
    id + "stroke",
    [
      [0, mid, 0.17],
      [0.4, light, 0.75],
      [1, light, 0.98],
    ],
    true,
  );
  const g = node("g", { "clip-path": `url(#${id}clip)` });
  g.append(
    node("path", { d: silhouette, fill: wash, opacity: kind === "cloud" ? 0.64 : 0.43 }),
    node("path", { d: silhouette, fill: shade, opacity: 0.7 }),
  );
  if (["rain", "snow", "wet", "thunder"].includes(kind)) paintPrecipitation(g, id, light, mid, kind === "snow");
  else paintFlow(g, kind, wash);
  if (kind === "thunder")
    g.append(
      node("path", {
        d: "M210 9l-24 29 13-1-13 21 13-2-6 14",
        stroke: light,
        fill: "none",
        "stroke-width": 2.3,
        "vector-effect": "non-scaling-stroke",
      }),
    );
  svg.append(g);
  return svg;
}

/** The scenic preview is deliberately separate from the vertical time plot. */
export function illustratedWeather(band, otherBands) {
  if (!band) return "quiet";
  const moment = (band.start + band.end) / 2;
  const active = (kind) => otherBands.some((e) => e.kind === kind && e.start <= moment && moment < e.end);
  if (["wet", "rain"].includes(band.kind) && active("thunder")) return "thunder";
  if (band.kind === "wet") return active("snow") ? "snow" : active("rain") ? "rain" : "wet";
  return band.kind;
}
const scenes = {
  wet: ["#0b203c", "#6693aa", "#233a58", "#0b2635", "#b5e8ee"],
  rain: ["#142640", "#7596ad", "#324e69", "#112a34", "#bde9f2"],
  thunder: ["#18152d", "#8272a2", "#372f58", "#1b233d", "#e3d9fc"],
  snow: ["#253954", "#a2bad0", "#738fa7", "#355371", "#eff7fc"],
  cloud: ["#29394e", "#abb6bd", "#435b6d", "#1d3447", "#e5eaed"],
  wind: ["#144455", "#9caeab", "#45717d", "#193740", "#d6eae3"],
  sun: ["#476077", "#ecc187", "#73858b", "#29434d", "#fff1a7"],
  heat: ["#593d54", "#f7ac77", "#984f60", "#432e43", "#ffe1a8"],
  cold: ["#233252", "#9aaccf", "#496687", "#2b3e62", "#cde5fa"],
  quiet: ["#192c44", "#8ca6ac", "#547486", "#223d4b", "#cad9dd"],
};
export function weatherVignette(kind) {
  const [sky, horizon, ridge, ground, lit] = scenes[kind] ?? scenes.quiet;
  const wet = ["wet", "rain", "thunder"].includes(kind),
    snow = kind === "snow",
    glow = ["sun", "heat"].includes(kind);
  const id = "replayScene" + ++artId,
    scene = node("svg", { viewBox: "0 0 720 270", preserveAspectRatio: "xMidYMid slice", class: "replay-vignette", "aria-hidden": "true" });
  const defs = node("defs", {});
  scene.append(defs);
  const skyWash = gradient(
    defs,
    id + "sky",
    [
      [0, sky, 1],
      [0.68, horizon, 1],
      [1, ridge, 1],
    ],
    true,
  );
  const water = gradient(
    defs,
    id + "lake",
    [
      [0, horizon, 0.98],
      [0.56, ridge, 1],
      [1, ground, 1],
    ],
    true,
  );
  const dark = gradient(
    defs,
    id + "dark",
    [
      [0, sky, 0.38],
      [0.42, sky, 0],
      [1, sky, 0.22],
    ],
    true,
  );
  scene.append(node("rect", { width: 720, height: 270, fill: skyWash }));
  if (glow) {
    scene.append(
      node("circle", { cx: 545, cy: 83, r: 74, fill: lit, opacity: 0.14 }),
      node("circle", { cx: 545, cy: 83, r: 39, fill: lit, opacity: 0.95 }),
    );
  }
  const veil = gradient(defs, id + "mist", [
    [0, sky, 0.48],
    [0.52, lit, 0.11],
    [1, sky, 0],
  ]);
  scene.append(
    node("path", { d: "M0 18Q114 1 227 31T424 25T720 38V98Q578 77 422 102T209 89T0 119Z", fill: veil, opacity: glow ? 0.22 : 0.8 }),
    node("path", {
      d: "M0 174L63 139 106 145 163 125 207 137 274 105 345 144 410 117 469 143 522 132 586 157 649 143 720 174V233H0Z",
      fill: ridge,
      opacity: 0.41,
    }),
    node("path", {
      d: "M0 180L70 152 128 171 194 151 261 163 333 151 409 176 480 159 528 170 642 146 720 170V236H0Z",
      fill: ridge,
      opacity: 0.83,
    }),
    node("path", { d: "M0 185Q142 176 264 185T536 177T720 187V270H0Z", fill: water }),
    node("path", { d: "M0 214Q87 203 166 223T291 239Q161 238 119 270H0ZM720 227Q645 216 607 229T562 270H720Z", fill: ground }),
  );
  const lake = node("g", { class: "replay-vignette-water" });
  for (let i = 0; i < 65; i++) {
    const x = noise(15, i * 7) * 740,
      y = 186 + noise(17, i * 13) * 84,
      w = 4 + noise(11, i * 19) * 42;
    lake.append(
      node("path", {
        d: `M${x} ${y}q${w * 0.42} -${1 + (i % 2)} ${w} 0`,
        fill: "none",
        stroke: lit,
        opacity: 0.09 + noise(45, i * 11) * 0.42,
        "stroke-width": 0.8,
      }),
    );
  }
  scene.append(lake);
  if (wet || snow) {
    const stripes = node("g", { class: snow ? "vignette-snow" : "vignette-rain" });
    for (let i = 0; i < (snow ? 118 : 165); i++) {
      const x = noise(51, i * 7) * 766,
        y = noise(15, i * 17) * 324 - 42,
        t = noise(31, i * 19),
        l = 12 + t * 38;
      stripes.append(
        snow
          ? node("circle", { cx: x, cy: y, r: 1 + t * 2.3, fill: lit, opacity: 0.24 + t * 0.59 })
          : node("path", {
              d: `M${x} ${y}l${-l * 0.43} ${l}`,
              fill: "none",
              stroke: lit,
              opacity: 0.16 + t * 0.6,
              "stroke-width": 0.75 + t * 1.5,
              "stroke-linecap": "round",
            }),
      );
    }
    scene.append(stripes);
  }
  if (kind === "thunder")
    scene.append(
      node("path", {
        class: "vignette-lightning",
        d: "M495 23l-38 56 19-2-34 49 18-8-25 40",
        fill: "none",
        stroke: lit,
        "stroke-width": 3,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
  if (kind === "wind" || kind === "heat") {
    for (let i = 0; i < 7; i++) {
      const y = 49 + i * 15,
        x = 115 + noise(2, i * 7) * 195;
      scene.append(
        node("path", {
          class: "vignette-breeze",
          d: `M${x - 120} ${y}q60 -16 134 0t192 -6`,
          fill: "none",
          stroke: lit,
          opacity: 0.42,
          "stroke-width": 1.5,
          "stroke-linecap": "round",
        }),
      );
    }
  }
  scene.append(node("rect", { width: 720, height: 270, fill: dark, "pointer-events": "none" }));
  return scene;
}
export function updateWeatherVignette(host, band, bands, strength) {
  const kind = illustratedWeather(band, bands);
  if (host.dataset.scene !== kind) host.replaceChildren(weatherVignette(kind));
  host.dataset.scene = kind;
  host.style.setProperty("--scene-strength", band ? strength(band) : 0.36);
}
