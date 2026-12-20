/** A purely local visual weather scene. Calling this helper never obtains observations. */
const SVG = "http://www.w3.org/2000/svg";
const known = new Set(["sunny", "partly-cloudy", "cloudy", "rain", "snow", "wind", "fog", "aurora", "neutral"]);
let sceneId = 0;
function svg(name, attributes = {}) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v));
  return el;
}
const cloudPath =
  "M-6 33C-7 23 5 16 16 20c9-13 24-15 36-8 12-18 40-17 50 5 13-5 24 0 28 11 14-2 27 3 27 11 0 6-10 9-24 9H10c-9 0-17-6-16-15Z";
const palette = {
  day: ["#3e748f", "#80aeb4", "#e9ae69", "#f3d796", "#506b78", "#3e5f5e", "#253f3f"],
  night: ["#102538", "#213b4e", "#716172", "#ac8173", "#40596b", "#283e4e", "#192f36"],
  storm: ["#20394a", "#4c6a79", "#8b9f9f", "#adbdad", "#556d75", "#344f58", "#203b41"],
  snow: ["#435d79", "#768da4", "#c3aeb0", "#ded6c6", "#788ea3", "#52697d", "#304e58"],
  aurora: ["#091e36", "#164459", "#346a71", "#649384", "#3b6270", "#244653", "#152f3b"],
};
const foreground =
  "M0 245 45 249 84 236 121 239 157 223 182 231 207 227 247 244 274 245 313 252 350 250 382 239 417 221 443 215 473 223 518 218 535 224 574 207 622 220 652 207 684 216 705 207 761 221 784 213 840 231V270H0Z";
const midground =
  "M0 238 65 211 92 214 125 196 150 200 191 177 215 183 251 176 273 189 305 182 323 192 385 206 433 203 458 193 499 190 538 171 565 184 598 171 624 179 654 164 685 178 720 176 750 202 785 200 840 214V270H0Z";
const skyline =
  "M0 209 31 195 72 191 102 178 121 181 172 153 214 160 244 145 274 150 315 125 334 129 360 116 378 127 398 109 415 117 448 98 471 108 487 105 515 117 530 113 554 125 573 122 603 142 627 144 666 160 703 154 732 166 748 165 791 187 816 182 840 199V270H0Z";
const layer = (parent, name) => {
  const g = svg("g", { class: name });
  parent.append(g);
  return g;
};
function gradient(defs, id, name, stops, attributes = {}) {
  const g = svg(name, { id, ...attributes });
  for (const [offset, color, opacity = 1] of stops) g.append(svg("stop", { offset, "stop-color": color, "stop-opacity": opacity }));
  defs.append(g);
  return `url(#${id})`;
}
function path(parent, d, attributes) {
  const el = svg("path", { d, ...attributes });
  parent.append(el);
  return el;
}
function deterministic(i, m) {
  return ((i * 9973 + i * i * 1327 + 743) % m) / m;
}
function pines(g) {
  for (const [offset, start, end, scale] of [
    [22, 0, 290, 1],
    [45, 545, 840, 1.1],
  ]) {
    for (let i = 0; i < 32; i++) {
      const x = start + deterministic(i + offset, 1007) * (end - start),
        h = (4 + deterministic(i + offset, 373) * 26) * scale;
      const y = 238 + (x < 300 ? deterministic(i, 303) * 12 : deterministic(i, 203) * 11);
      path(g, `M${x.toFixed(1)} ${(y - h).toFixed(1)}l${(h * 0.25).toFixed(1)} ${h.toFixed(1)}h${(-h * 0.5).toFixed(1)}Z`, {
        fill: i % 3 ? "#152d30" : "#1b3536",
        "fill-opacity": 0.96,
      });
    }
  }
}
function animateWeather(scene, condition, isDay, gradients) {
  if (condition === "aurora") {
    for (let i = 0; i < 3; i++) {
      const wrapper = layer(scene, "ask-aurora-wrapper"),
        g = layer(wrapper, `ask-aurora-ribbon ask-aurora-ribbon-${i}`);
      const ribbon = [
        "M74 44C184 12 221 24 302 61S438 83 509 56 651 12 812 43c-151-11-139 66-293 68S321 72 270 69 145 56 74 44Z",
        "M99 70C193 43 241 50 305 77s142 31 195 3 177-32 314-13c-145 9-193 47-332 50s-203-17-270-30-103-13-113-17Z",
        "M221 49c70-31 202-13 260 10s123 18 251-9C670 94 523 112 459 80S290 65 221 49Z",
      ][i];
      path(g, ribbon, { fill: gradients.aurora, "fill-opacity": i === 0 ? 0.82 : 0.51 });
      for (let j = 0; j < 24; j++) {
        const x = 247 + j * 17;
        const y = 50 + Math.sin(j * 0.25 + i * 0.82) * 13 + deterministic(j + i * 39, 327) * 14 + i * 6;
        path(g, `M${x} ${y.toFixed(1)}q7 11 5 ${Math.round(13 + deterministic(j, 917) * 25)}`, {
          fill: "none",
          stroke: i === 2 ? "#91badf" : "#a0edd7",
          "stroke-opacity": 0.18,
          "stroke-width": 2,
        });
      }
    }
  }
  if (["neutral", "partly-cloudy", "cloudy", "rain", "snow", "wind", "fog"].includes(condition)) {
    const count = condition === "neutral" ? 2 : condition === "partly-cloudy" ? 3 : 6;
    for (let i = 0; i < count; i++) {
      const g = layer(scene, "ask-cloud-drift ask-cloud-drift-" + (i % 3));
      const x = 25 + i * 148,
        y = (["rain", "snow", "cloudy"].includes(condition) ? 36 : 20) + deterministic(i, 217) * 60;
      const sx = 1.16 + deterministic(i, 538) * 0.6;
      path(g, cloudPath, {
        transform: `translate(${x} ${y}) scale(${sx} ${0.38 + (i % 3) * 0.08})`,
        fill: isDay ? gradients.cloud : "#bbd7df",
        "fill-opacity": condition === "partly-cloudy" ? 0.64 : isDay ? 0.36 : 0.14,
      });
    }
  }
  if (condition === "rain" || condition === "snow") {
    for (let row = 0; row < 3; row++) {
      const effects = layer(scene, `ask-precipitate ask-precipitate-${row}`);
      for (let i = 0; i < 34; i++) {
        const n = i + row * 37,
          x = deterministic(n, 2003) * 875 - 20,
          y = deterministic(n + 76, 571) * 250 - 35;
        if (condition === "rain")
          path(effects, `M${x.toFixed(1)} ${y.toFixed(1)}l-7 15`, {
            fill: "none",
            stroke: "#d4f4fb",
            "stroke-opacity": 0.32 + (i % 4) * 0.08,
            "stroke-width": 0.7 + (i % 3) * 0.28,
            "stroke-linecap": "round",
          });
        else
          effects.append(svg("circle", { cx: x, cy: y, r: 1.2 + (i % 5) * 0.31, fill: "#fbffff", "fill-opacity": 0.38 + (i % 3) * 0.15 }));
      }
    }
  }
  if (condition === "fog") {
    for (let i = 0; i < 3; i++) {
      const g = layer(scene, "ask-fog-drift ask-cloud-drift-" + i);
      g.append(svg("ellipse", { cx: 100 + i * 235, cy: 176 + i * 10, rx: 250, ry: 29, fill: gradients.fog }));
    }
  }
  if (condition === "wind") {
    for (let i = 0; i < 5; i++) {
      const g = layer(scene, "ask-wind-flow ask-cloud-drift-" + (i % 3)),
        x = 63 + i * 144,
        y = 85 + deterministic(i, 313) * 108;
      path(g, `M${x} ${y.toFixed(1)}q47 -21 84 -3t42 -14`, {
        fill: "none",
        stroke: "#ecf8de",
        "stroke-opacity": 0.55,
        "stroke-width": 1.1,
        "stroke-linecap": "round",
        "stroke-dasharray": "36 16 12 8 25",
      });
    }
  }
}

/** Render any named weather condition, or a decorative landscape for unknown data. No inference or I/O. */
export function renderAskWeatherStage(target, { condition = "neutral", isDay = true, caption = "", detail = "" } = {}) {
  const type = known.has(condition) ? condition : "neutral";
  const id = "ask-landscape-" + ++sceneId;
  const series =
    type === "aurora"
      ? palette.aurora
      : type === "rain" || type === "cloudy" || type === "fog"
        ? palette.storm
        : type === "snow"
          ? palette.snow
          : isDay
            ? palette.day
            : palette.night;
  const [upper, middle, horizon, glow, far, near, front] = series;
  const scene = document.createElement("figure");
  scene.className = "ask-weather-stage";
  scene.dataset.condition = type;
  const art = svg("svg", {
    viewBox: "0 0 840 270",
    preserveAspectRatio: "xMidYMid slice",
    "aria-hidden": "true",
    focusable: "false",
    class: "ask-weather-art",
  });
  const defs = svg("defs");
  art.append(defs);
  const sky = gradient(
    defs,
    id + "-sky",
    "linearGradient",
    [
      [0, upper],
      [0.61, middle],
      [0.89, horizon],
      [1, glow],
    ],
    { x1: 0, y1: 0, x2: 0, y2: 1 },
  );
  const haze = gradient(defs, id + "-haze", "radialGradient", [
    [0, glow, 0.95],
    [0.47, horizon, 0.35],
    [1, glow, 0],
  ]);
  const cloud = gradient(
    defs,
    id + "-cloud",
    "linearGradient",
    [
      [0, "#fff1d9", 0.72],
      [1, "#cbdcdf", 0.38],
    ],
    { x1: 0, y1: 0, x2: 0, y2: 1 },
  );
  const fog = gradient(defs, id + "-fog", "radialGradient", [
    [0, "#e7eeea", 0.7],
    [0.62, "#c0d5d6", 0.44],
    [1, "#c0d5d6", 0],
  ]);
  const aurora = gradient(
    defs,
    id + "-aurora",
    "linearGradient",
    [
      [0, "#6283d2", 0],
      [0.38, "#7396e3", 0.68],
      [0.77, "#99f0ba", 0.86],
      [1, "#bbeb8f", 0.03],
    ],
    { x1: 0, y1: 0, x2: 0, y2: 1 },
  );
  const water = gradient(
    defs,
    id + "-water",
    "linearGradient",
    [
      [0, near],
      [1, front],
    ],
    { x1: 0, y1: 0, x2: 0, y2: 1 },
  );
  art.append(svg("rect", { width: 840, height: 270, fill: sky }), svg("ellipse", { cx: 529, cy: 148, rx: 326, ry: 119, fill: haze }));
  if (!isDay || type === "aurora") {
    for (let i = 0; i < 62; i++) {
      const x = deterministic(i, 973) * 840,
        y = 5 + deterministic(i, 739) * 125;
      art.append(
        svg("circle", {
          cx: x,
          cy: y,
          r: 0.38 + (i % 13 === 0 ? 0.87 : 0.3),
          fill: "#fff2cd",
          "fill-opacity": 0.17 + (i % 6) * 0.09,
          class: i % 13 === 0 ? "ask-stage-star" : "",
        }),
      );
    }
  }
  if (["sunny", "partly-cloudy", "neutral"].includes(type)) {
    const body = layer(art, "ask-weather-orb"),
      y = isDay ? 109 : 56;
    const glowFill = gradient(defs, id + "-orb-glow", "radialGradient", [
      [0, isDay ? "#ffde93" : "#d9e2cf", 0.78],
      [0.52, isDay ? "#ffbd70" : "#d1f7e7", 0.26],
      [1, isDay ? "#ffdcad" : "#a1d9e5", 0],
    ]);
    body.append(
      svg("circle", { cx: 546, cy: y, r: isDay ? 67 : 47, fill: glowFill }),
      svg("circle", { cx: 546, cy: y, r: isDay ? 22 : 10.5, fill: isDay ? "#fff0b3" : "#e6eee0" }),
    );
  }
  animateWeather(art, type, isDay, { aurora, cloud, fog });
  path(art, skyline, { fill: far });
  const ridge = layer(art, "ask-stage-ridge");
  path(
    ridge,
    "M244 145 274 150 315 125 334 129 360 116 378 127 398 109 415 117 448 98 471 108 487 105 515 117 530 113 554 125 573 122 603 142 567 133 551 138 515 128 491 135 469 122 451 128 428 119 403 130 376 135 360 128 332 142 313 138 275 160Z",
    { fill: type === "snow" ? "#e6ebec" : "#d9e3d9", "fill-opacity": type === "snow" ? 0.8 : 0.4 },
  );
  for (const [d, c] of [
    ["M315 125 331 146l30 9-30-4-34 6Z", "#194250"],
    ["M398 109 414 146l25 6-41-2-31 11Z", near],
    ["M448 98l-1 37-33 34 50-16 20-34Z", "#97aead"],
    ["M487 105l3 35 43 18-27-28Z", near],
    ["M554 125l-33 16 22 11 44 8-20-14Z", "#abc0bb"],
  ])
    path(ridge, d, { fill: c, "fill-opacity": 0.39 });
  for (let i = 0; i < 8; i++)
    path(ridge, `M${250 + i * 43} ${160 + (i % 3) * 5}q21 -7 38 -5t47 -3`, {
      fill: "none",
      stroke: "#d9e9df",
      "stroke-opacity": 0.2,
      "stroke-width": 0.75,
    });
  path(art, midground, { fill: near });
  path(art, "M307 244q64-45 127-32 46 7 121 31l25 27H280Z", { fill: water });
  const shimmer = layer(art, "ask-stage-shimmer");
  for (let i = 0; i < 11; i++) {
    const x = 320 + i * 2 + deterministic(i, 312) * 117,
      y = 218 + i * 3.8;
    path(shimmer, `M${x.toFixed(1)} ${y.toFixed(1)}h${Math.round(10 + deterministic(i, 903) * 104)}`, {
      fill: "none",
      stroke: isDay ? "#ffd8aa" : "#aed8d5",
      "stroke-opacity": 0.11 + (i % 5) * 0.07,
      "stroke-width": i % 3 === 0 ? 1.4 : 0.75,
      "stroke-linecap": "round",
    });
  }
  path(art, foreground, { fill: front });
  pines(layer(art, "ask-stage-pines"));
  scene.append(art);
  if (caption || detail) {
    const notes = document.createElement("figcaption");
    notes.className = "ask-weather-stage-label";
    if (caption) {
      const lead = document.createElement("strong");
      lead.textContent = caption;
      notes.append(lead);
    }
    if (detail) {
      const line = document.createElement("span");
      line.textContent = detail;
      notes.append(line);
    }
    scene.append(notes);
  }
  target.replaceChildren(scene);
  return scene;
}
