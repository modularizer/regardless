/**
 * One layered vector weather renderer. The provider supplies the condition and optional numbers;
 * precipitation type is never inferred from amount, and a missing sky forecast never draws a sun.
 */
import { aqiBand, iconColors, iconStyle, isNumber, windBearing, windSummary } from "./icon-style.js";
import { hazardGlyph, hazardLabels } from "./icon-hazards.js";

const ns = "http://www.w3.org/2000/svg";
let serial = 0;
export const weatherIconLabels = {
  clear: "Clear",
  night: "Clear night",
  mostlyClear: "Mostly clear",
  partlyCloudy: "Partly cloudy",
  partlyCloudyNight: "Partly cloudy night",
  overcast: "Overcast",
  fog: "Fog",
  rimeFog: "Freezing fog",
  drizzle: "Drizzle",
  freezingDrizzle: "Freezing drizzle",
  rain: "Rain",
  heavyRain: "Heavy rain",
  freezingRain: "Freezing rain",
  showers: "Rain showers",
  sleet: "Sleet",
  snow: "Snow",
  heavySnow: "Heavy snow",
  snowGrains: "Snow grains",
  snowShowers: "Snow showers",
  thunder: "Thunderstorm",
  hail: "Thunderstorm with hail",
  thunderSnow: "Thunder with snow",
  thunderSleet: "Thunder with sleet",
};
export const weatherIconPaths = Object.freeze({
  cloudCrest: "M3 26a6 6 0 0 1 6-6c1.3 0 2.6.3 3.5.9a8.1 8.1 0 0 1 15.9-1 6.7 6.7 0 0 1 10.2 5.7",
  cloudFront: "M9 32a6 6 0 0 1 0-12c1.3 0 2.6.3 3.5.9a8.1 8.1 0 0 1 15.9-1 6.7 6.7 0 1 1 3.4 12.1Z",
  cloudBack: "M21 19a5 5 0 0 1 6-5 7 7 0 0 1 12 2 4 4 0 0 1 0 8H23a4 4 0 0 1-2-5Z",
  cloudHighlight: "M9 23a3.7 3.7 0 0 0-2 4M15 19a5.5 5.5 0 0 1 7-2",
  raindrop: "M0-3.4C.7-2 2.5-.45 2.5 1a2.5 2.5 0 0 1-5 0C-2.5-.45-.7-2 0-3.4Z",
  snowflake: "M0 -3V3M-2.6 -1.5 2.6 1.5M2.6 -1.5 -2.6 1.5M0 -1.8 -1 -2.5M0 -1.8 1 -2.5",
  moon: "M22 7a10 10 0 1 0 9 15A10 10 0 0 1 22 7Z",
});
const wet = new Set([
  "rainAndSnow",
  "drizzle",
  "freezingDrizzle",
  "rain",
  "heavyRain",
  "freezingRain",
  "showers",
  "sleet",
  "snow",
  "heavySnow",
  "snowGrains",
  "snowShowers",
  "thunder",
  "hail",
  "thunderSnow",
  "thunderSleet",
]);
const ice = new Set([
  "freezingDrizzle",
  "freezingRain",
  "sleet",
  "snow",
  "heavySnow",
  "snowGrains",
  "snowShowers",
  "hail",
  "thunderSnow",
  "thunderSleet",
]);
const storm = new Set(["thunder", "hail", "thunderSnow", "thunderSleet"]);
const showers = new Set(["showers", "snowShowers"]);
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
function tag(name, values = {}) {
  const node = document.createElementNS(ns, name);
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, String(value));
  return node;
}
function path(parent, d, attrs = {}) {
  parent.append(tag("path", { d, ...attrs }));
}
function gradient(parent, id, first, last) {
  const node = tag("linearGradient", { id, x1: "16%", y1: "4%", x2: "78%", y2: "100%" });
  node.append(tag("stop", { offset: "0%", "stop-color": first }), tag("stop", { offset: "100%", "stop-color": last }));
  parent.append(node);
}
function snowflake(g, x, y, r) {
  const f = tag("g", { transform: `translate(${x} ${y}) scale(${r})`, stroke: "var(--home-snow-mark, #31679a)", "stroke-width": "var(--home-snow-weight, .8)", fill: "none", "data-snowflake": "" });
  path(f, weatherIconPaths.snowflake);
  g.append(f);
}
function sun(g, cx, cy, r, fill, palette) {
  const rays = tag("g", { stroke: palette.sun, "stroke-width": "1.35", opacity: ".97", "data-sun-rays": "" });
  for (let k = 0; k < 8; k++) {
    const th = (k * Math.PI) / 4,
      x = Math.cos(th),
      y = Math.sin(th);
    rays.append(tag("line", { x1: cx + x * (r + 2.4), y1: cy + y * (r + 2.4), x2: cx + x * (r + 4.5), y2: cy + y * (r + 4.5) }));
  }
  g.append(rays, tag("circle", { cx, cy, r, fill, stroke: palette.ink, "stroke-width": "1.05" }));
}
function moon(g, small, fill, palette) {
  const m = tag("g", { transform: small ? "translate(-1 -4) scale(.83)" : "translate(3 4)" });
  path(m, weatherIconPaths.moon, { fill, stroke: palette.ink, "stroke-width": "1.3" });
  path(m, "M33 8v6m-3-3h6M38 18v4m-2-2h4", { stroke: palette.ink, "stroke-width": "1.2" });
  g.append(m);
}
function clouds(g, cloudiness, condition, fill, compressed, palette, outline, wetWind = 0) {
  const transform = wetWind
    ? (wetWind === 1 ? "translate(1 -4) scale(.87)" : "translate(9 -4) scale(.87)")
    : compressed
    ? "translate(0 -5)"
    : condition === "mostlyClear" && cloudiness < 0.45
      ? "translate(10 9) scale(.75)"
      : "translate(0 2)";
  const c = tag("g", { transform, stroke: palette.ink, "stroke-width": "1.25" });
  if (cloudiness >= 0.55 || condition === "overcast")
    path(c, weatherIconPaths.cloudBack, {
      fill: outline ? "none" : palette.cloud,
      opacity: ".83",
    });
  path(c, weatherIconPaths.cloudFront, {
    fill,
    opacity: clamp(0.94 + cloudiness * 0.06, 0.94, 1),
  });
  if (!outline)
    path(c, weatherIconPaths.cloudHighlight, { stroke: "#fcfdff", "stroke-width": "1.15", fill: "none", opacity: ".88" });
  g.append(c);
  return c;
}
const precipKinds = {
  none: "No precipitation",
  drizzle: "Drizzle",
  rain: "Rain",
  freezingRain: "Freezing rain",
  sleet: "Sleet",
  snow: "Snow",
  hail: "Hail",
  rainAndSnow: "Rain & snow",
};
/** A mark is a qualitative amount step, not one millimetre or centimetre. */
export function precipitationMarkCount(kind, amount) {
  if (!isNumber(amount)) return 1;
  if (amount <= 0) return 0;
  // Snow is falling depth in cm. The nine marks span a dusting through 18″+.
  const steps = kind === "snow" ? [0.25, 0.75, 1.5, 3, 5, 8, 12, 18].map((inches) => inches * 2.54) : [0.3, 0.9, 2, 4, 8, 16];
  return 1 + steps.filter(step => amount >= step).length;
}

/** One compact hour uses up to three marks, preserving the separate source units. */
export function hourlyPrecipitationCount(kind, amount) {
  if (!isNumber(amount) || amount <= 0) return 0;
  const count = precipitationMarkCount(kind, amount);
  return kind === "snow" ? Math.min(3, count) : count >= 5 ? 3 : count >= 3 ? 2 : 1;
}

export const hourlyPrecipitationIntensity = (count) => ["", "Light", "Moderate", "Heavy"][count] ?? "";

export function drawHourlyPrecipitationMark(parent, kind, x, y, size = 1) {
  const transform = `translate(${x} ${y}) scale(${size})`;
  path(parent, kind === "rain" ? weatherIconPaths.raindrop : weatherIconPaths.snowflake, {
    transform, "data-hourly-precip-mark": kind,
    ...(kind === "rain" ? { fill: "var(--home-rain-mark, #92e3b0)" } :
      { fill: "none", stroke: "var(--home-snow-mark, #e9f1ff)", "stroke-width": 1.35 }),
  });
}

// Mix the same marks along one band. A light shower stays close to the middle.
export function precipitationBandPositions(rainCount, snowCount = 0, spacing = 5.6, span = 31) {
  const marks = [...Array.from({ length: rainCount }, (_, i) => ({ kind: "rain", rank: (i + .5) / rainCount })),
    ...Array.from({ length: snowCount }, (_, i) => ({ kind: "snow", rank: (i + .5) / snowCount }))]
    .sort((a, b) => a.rank - b.rank);
  const step = marks.length > 1 ? Math.min(spacing, span / (marks.length - 1)) : 0;
  return marks.map(({ kind }, i) => ({ kind, x: 24 + (i - (marks.length - 1) / 2) * step }));
}

// Mixed weather has a tighter mark budget so both shapes stay legible at calendar size.
export function mixedPrecipitationMarks(rain, snow) {
  const rainTier = precipitationMarkCount("rain", rain);
  const compactRain = rainTier >= 5 ? 3 : rainTier >= 3 ? 2 : Math.min(1, rainTier);
  return precipitationBandPositions(compactRain, precipitationMarkCount("snow", snow), 9, 36);
}

function drawWind(svg, { wind, gust, bearing, style, palette, hasHazard, withPrecipitation, behindCloud }) {
  if (style.windDisplay === "off" || Math.max(wind, gust) < 1) return;
  const direction = bearing !== null,
    compass = direction && ["both", "compass"].includes(style.windDisplay),
    stream = style.windDisplay !== "compass" || !direction;
  const ink = `var(--home-wind-mark, ${palette.wind})`;
  if (stream) {
    const flow = tag("g", {
      "data-wind-flow": "",
      "data-wind-placement": behindCloud ? "cloud-edge" : "under-sky",
      stroke: ink,
      fill: "none",
      "stroke-width": clamp(1.1 + wind / (withPrecipitation ? 80 : 55), 1.1, withPrecipitation ? 1.9 : 2.5),
      opacity: ".95",
    });
    if (direction && Math.sin((bearing * Math.PI) / 180) > 0.15) flow.setAttribute("transform", "translate(48 0) scale(-1 1)");
    // Enter the cloud silhouette, then emerge from its shoulder; rain keeps its own space underneath.
    path(flow, behindCloud ? "M24 16.5h15c4.3 0 5.1-5.1 1.8-5.8" : withPrecipitation ? "M7 42h14q4 0 4-1.9" : "M7 35h16c3.5 0 4.9-4.2 1.4-4.7");
    if (wind >= 18) path(flow, behindCloud ? "M24 21h18q3.9 0 3.3-3.3" : withPrecipitation ? "M5 44h16c2.9 0 4-1.3 4.3-2.4" : "M5 38h16c2.9 0 4-1.3 4.3-2.4");
    if (wind >= 42) path(flow, behindCloud ? "M29 25.5h14.2" : withPrecipitation ? "M30 41.5h11" : "M11 31h7.5");
    if (gust >= wind + 8) {
      const mark = tag("path", { d: behindCloud ? "M28 27.4h9q4.5 0 5.3-1.1" : withPrecipitation ? "M7 46h15.2" : "M7 41h15.2",
        stroke: ink, "stroke-width": "1.2", ...(behindCloud ? {} : { "stroke-dasharray": "2 2" }), "data-wind-gust": "" });
      flow.append(mark);
    }
    if (behindCloud && withPrecipitation) svg.insertBefore(flow, behindCloud);
    else svg.append(flow);
  }
  if (compass) {
    const position = hasHazard ? 12 : 37;
    const g = tag("g", { transform: `translate(${position} 37)`, "data-wind-compass": "", stroke: ink });
    g.append(tag("circle", { cx: 0, cy: 0, r: 9.2, fill: "#fffffc", "fill-opacity": ".96", "stroke-width": "1" }));
    path(g, "M0-8v1.6m0 12.8V8M-8 0h1.6m12.8 0H8", { "stroke-width": ".7" });
    const directionArrow = tag("g", { transform: `rotate(${(bearing + 180) % 360})`, "data-wind-to": (bearing + 180) % 360 });
    path(directionArrow, "M0 5.8V-4.5m-3 2.1L0-5.6l3 3.2", { fill: "none", "stroke-width": clamp(1.3 + wind / 50, 1.3, 2.5) });
    g.append(directionArrow);
    svg.append(g);
  }
}

function drawHazardChance(svg, chance, palette, small) {
  const width = small ? 17 : 26,
    y = small ? 47.3 : 44,
    x = small ? 30 : 11;
  svg.append(tag("rect", { x, y, width, height: 1.5, rx: 0.7, fill: palette.ground }));
  if (chance > 0)
    svg.append(
      tag("rect", { x, y, width: (width * chance) / 100, height: 1.5, rx: 0.7, fill: palette.hazard, "data-hazard-probability": chance }),
    );
}
/** Forecast values use SI units; visual options do not change source data. */
export function weatherIcon(forecast = {}, units = "metric", options = {}) {
  if (!forecast || typeof forecast !== "object") forecast = {};
  const {
    condition,
    windKmh,
    gustKmh,
    windFromDegrees,
    precipitationMm,
    rainfallMm,
    snowfallCm,
    cloudPercent,
    daylight,
    precipType,
    visibilityKm,
    denseFog,
    waterTemperatureC,
    waveHeightM,
    lightning,
    hazard,
    hazardOnly,
    airQualityIndex,
    airQualityMark,
    precipitationProbability,
    hazardProbability,
    hailDiameterMm,
    hailAccumulationMm,
  } = forecast;
  const style = iconStyle(options),
    palette = iconColors(style);
  const known = Object.hasOwn(weatherIconLabels, condition ?? ""),
    hasHazard = Object.hasOwn(hazardLabels, hazard ?? "");
  const type = Object.hasOwn(precipKinds, precipType ?? "") ? precipType : null;
  const precipitation = type && type !== "none" ? type : condition;
  const wind = isNumber(windKmh) ? clamp(windKmh, 0, 250) : 0;
  const gust = isNumber(gustKmh) ? clamp(gustKmh, 0, 300) : 0;
  const bearing = windBearing(windFromDegrees);
  const precip = isNumber(precipitationMm) ? clamp(precipitationMm, 0, 100) : 0;
  const cover = isNumber(cloudPercent) ? clamp(cloudPercent / 100, 0, 1) : undefined;
  const chance = isNumber(precipitationProbability) ? clamp(precipitationProbability, 0, 100) : null;
  const hazardChance = isNumber(hazardProbability) ? clamp(hazardProbability, 0, 100) : null;
  const marine = isNumber(waterTemperatureC) || isNumber(waveHeightM);
  const aqi = isNumber(airQualityIndex) && airQualityIndex >= 0 ? Math.round(airQualityIndex) : null;
  if (
    !known &&
    !hasHazard &&
    Math.max(wind, gust) < 1 &&
    precip === 0 &&
    (cover ?? 0) < 0.14 &&
    aqi === null &&
    !marine &&
    !denseFog &&
    !lightning &&
    !type &&
    !isNumber(visibilityKm) &&
    (chance ?? 0) <= 0
  )
    return null;
  const id = "wx" + ++serial;
  const terms = [known ? weatherIconLabels[condition] : ""];
  if (hasHazard)
    terms.push(hazardLabels[hazard] + (hazardChance === null ? "" : " · " + Math.round(hazardChance) + "% supplied probability"));
  if (isNumber(cloudPercent)) terms.push(Math.round(cloudPercent) + "% cloud");
  if (type) terms.push(precipKinds[type]);
  if (isNumber(precipitationMm))
    terms.push(units === "us" ? (precip / 25.4).toFixed(2) + " in precipitation" : precip.toFixed(1) + " mm precipitation");
  if (denseFog) terms.push("Dense fog");
  if (marine) terms.push("Offshore forecast");
  if (isNumber(visibilityKm)) terms.push(visibilityKm.toFixed(1) + " km visibility");
  if (aqi !== null) terms.push("US AQI " + aqi);
  terms.push(windSummary(forecast, units));
  const title = terms.filter(Boolean).join(" · ");
  const svg = tag("svg", {
    viewBox: "0 0 48 48",
    class: "weather-recap",
    width: style.size,
    height: style.size,
    role: "img",
    "aria-label": title,
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
  });
  const tooltip = tag("title");
  tooltip.textContent = title;
  svg.append(tooltip);
  if (style.background !== "transparent") {
    const attrs = { fill: palette.ground, stroke: palette.ink, "stroke-width": ".5", "stroke-opacity": ".3" };
    svg.append(
      style.background === "round"
        ? tag("circle", { cx: 24, cy: 24, r: 23.4, ...attrs })
        : tag("rect", { x: 1, y: 1, width: 46, height: 46, rx: 8, ...attrs }),
    );
  }
  if (hasHazard && hazardOnly) {
    svg.append(hazardGlyph(hazard, palette, false));
    if (hazardChance !== null) drawHazardChance(svg, hazardChance, palette, false);
    for (const line of svg.querySelectorAll("[stroke-width]"))
      line.setAttribute("stroke-width", String(Number(line.getAttribute("stroke-width")) * style.stroke));
    return svg;
  }
  const defs = tag("defs");
  const fill = (name, solid) => (style.texture === "outline" ? "none" : style.texture === "flat" ? solid : `url(#${id}${name})`);
  const thunder = typeof lightning === "boolean" ? lightning : storm.has(condition);
  gradient(defs, id + "sun", "#fff0a0", palette.sun);
  gradient(defs, id + "moon", "#fbfbff", "#a9c6ec");
  gradient(defs, id + "cloud", thunder ? "#d6e1ec" : "#fbfdff", thunder ? palette.ink : palette.cloud);
  svg.append(defs);
  const haze = denseFog || condition === "fog" || condition === "rimeFog" || (isNumber(visibilityKm) && visibilityKm < 2);
  const unknownPotential = type !== "none" && (chance ?? 0) > 0 && !wet.has(precipitation) && precip === 0;
  const rainy = type !== "none" && (wet.has(precipitation) || precip > 0 || unknownPotential);
  const impliedCover =
    condition === "overcast" || (rainy && !unknownPotential) || haze
      ? 0.85
      : condition === "partlyCloudy" || condition === "partlyCloudyNight"
        ? 0.45
        : condition === "mostlyClear"
          ? 0.19
          : 0;
  const cloudiness = cover ?? impliedCover;
  const hasCloud =
    cloudiness >= 0.14 ||
    ["mostlyClear", "partlyCloudy", "partlyCloudyNight", "overcast"].includes(condition) ||
    (rainy && !unknownPotential) ||
    haze;
  const isNight =
    daylight === "night" || daylight === "twilight" || (daylight !== "day" && (condition === "night" || condition === "partlyCloudyNight"));
  const celestial =
    (known && ["clear", "night", "mostlyClear", "partlyCloudy", "partlyCloudyNight"].includes(condition)) ||
    (showers.has(condition) && cloudiness < 0.68);
  if (celestial) {
    if (isNight) moon(svg, hasCloud, fill("moon", "#a9c6ec"), palette);
    else sun(svg, hasCloud ? 17 : 24, hasCloud ? 15 : 21, hasCloud ? 6.4 : 9, fill("sun", palette.sun), palette);
  }
  const windyWet = rainy && chance !== 0 && style.windDisplay !== "off" && Math.max(wind, gust) >= 1
    && (style.windDisplay !== "compass" || bearing === null) && !thunder && !haze;
  const wetWindSide = windyWet ? bearing !== null && Math.sin(bearing * Math.PI / 180) > .15 ? -1 : 1 : 0;
  const mainCloud = hasCloud || thunder
    ? clouds(svg, cloudiness, condition, fill("cloud", palette.cloud), rainy || haze || thunder, palette, style.texture === "outline", wetWindSide)
    : null;
  if (haze) {
    const g = tag("g", { stroke: "var(--home-fog-ink, #627988)", "stroke-width": denseFog ? "1.8" : "1.6", fill: "none",
      ...(denseFog ? { "data-dense-fog": "" } : {}) });
    path(g, denseFog ? (rainy ? "M4 25h9m-11 4h13m18 0h10" : "M6 28h34m-28 4h28m-34 4h28m-22 4h24")
      : isNumber(visibilityKm) && visibilityKm > 1 ? "M9 32h30m-25 5h20" : "M8 31h31m-27 4h24m-28 4h22m4 0h6");
    if (condition === "rimeFog") {
      snowflake(g, 35, 34, 0.75);
      snowflake(g, 14, 31, 0.72);
    }
    svg.append(g);
  }
  if (rainy && chance !== 0) {
    // Keep the source intensity pattern fixed; probability is a separate horizontal mask.
    const band = tag("g", { "data-precipitation-band": "" });
    if (wetWindSide) band.setAttribute("transform", `translate(${-3 * wetWindSide} -2.5)`);
    const mixed = precipitation === "rainAndSnow";
    if (chance !== null) {
      const span = (36 * chance) / 100;
      const mask = tag("clipPath", { id: id + "rain" });
      mask.append(tag("rect", { x: 24 - span / 2, y: mixed ? 27 : 29, width: span, height: mixed ? 17 : 15, "data-probability-percent": chance }));
      defs.append(mask);
      band.setAttribute("clip-path", `url(#${id}rain)`);
    }
    const cold = ice.has(precipitation) || mixed;
    const snowShape = /snow/i.test(precipitation);
    // Never let rain's water content decide how many snowflakes to draw.
    const rainAmount = isNumber(rainfallMm) ? rainfallMm : mixed ? null : isNumber(precipitationMm) ? precipitationMm : null;
    const length = precipitation === "drizzle" || precipitation === "freezingDrizzle"
      ? 2.3 : clamp(3.8 + Math.sqrt(Math.max(0, rainAmount ?? 0)) * 1.55, 3.8, mixed ? 5.1 : 8.3);
    const lean = clamp(Math.max(wind, gust * 0.7) / 14, 0, 3) * (bearing !== null && Math.sin((bearing * Math.PI) / 180) < -0.15 ? -1 : 1);
    const drop = (x, y, thickness = 1.45) => path(band, `M${x} ${y}l${-1 - lean} ${length}`, {
      fill: "none", stroke: `var(--home-rain-mark, ${palette.water})`, "stroke-width": thickness, "data-rain-mark": "",
    });
    const rainDrop = (x, y, size) => path(band, weatherIconPaths.raindrop, {
      transform: `translate(${x} ${y}) scale(${size})`,
      fill: `var(--home-rain-mark, ${palette.water})`, "data-rain-mark": "",
    });
    const positions = (count) => precipitationBandPositions(count).map(({ x }) => x);
    // At high densities stagger neighboring marks inside the same band instead of stacking types.
    const stagger = (i) => [-1.55, 2.65, -.75, 3.1, -1.8, 1.8, -1.2, 2.85, -.4, 3.3, -1.6, 1.7][i % 12];
    const hourlyRain = options.hourlyPrecipitation && (mixed || !cold && !thunder) ? hourlyPrecipitationCount("rain", rainfallMm) : 0;
    const hourlySnow = options.hourlyPrecipitation && (mixed || snowShape && !thunder) ? hourlyPrecipitationCount("snow", snowfallCm) : 0;
    if (hourlyRain || hourlySnow) {
      for (const { kind, x } of precipitationBandPositions(hourlyRain, hourlySnow, 9, 35)) {
        drawHourlyPrecipitationMark(band, kind, x, 34, hourlyRain + hourlySnow > 4 ? 1.23 : 1.42);
      }
    } else if (mixed) {
      band.setAttribute("data-mixed-precipitation", "");
      const marks = mixedPrecipitationMarks(rainAmount, snowfallCm);
      const flakeSize = marks.length <= 3 ? 1.42 : marks.length <= 5 ? 1.27 : marks.length <= 7 ? 1.11 : .97;
      const dropSize = marks.length <= 3 ? 1.17 : marks.length <= 7 ? 1 : .80;
      for (const [i, { kind, x }] of marks.entries()) {
        const y = 33.65 + (marks.length > 7 ? stagger(i) : i % 2 ? .4 : 0);
        if (kind === "snow") snowflake(band, x, y, flakeSize);
        else rainDrop(x, y, dropSize);
      }
    } else if (snowShape && precipitation !== "snowGrains") {
      const flakes = precipitationBandPositions(0, precipitationMarkCount("snow", snowfallCm), 7.8, 34);
      for (const [i, { x }] of flakes.entries()) {
        const y = 33 + (flakes.length > 6 ? stagger(i) : (i % 2) * 1.8);
        snowflake(band, x, y, flakes.length <= 3 ? 1.3 : flakes.length <= 6 ? 1.12 : .94);
      }
    } else if (!cold && !unknownPotential && !thunder) {
      const drops = positions(precipitationMarkCount("rain", rainAmount));
      for (const [i, x] of drops.entries()) {
        if (windyWet) rainDrop(x, 31.8 + (i % 2) * 2.2, drops.length > 4 ? .8 : 1.08);
        else drop(x + (1 + lean) / 2, 31 + (i % 2) * 2.8, drops.length > 4 ? 1.8 : 1.45);
      }
    } else {
      const amount = precipitation === "snowGrains" ? snowfallCm : rainAmount;
      const count = precipitationMarkCount(precipitation === "snowGrains" ? "snow" : "rain", amount);
      for (const [i, x] of positions(count).entries()) {
        const y = 31 + (i % 2) * 2.8;
        if (unknownPotential) {
          band.append(tag("circle", { cx: x, cy: y + 2, r: 1.1, fill: "none",
            stroke: `var(--home-rain-mark, ${palette.water})`, "stroke-width": "1", "data-unspecified-precipitation": "" }));
        } else if (precipitation === "hail" || precipitation === "snowGrains") {
          band.append(tag("circle", { cx: x, cy: y + 2,
            r: precipitation === "hail" ? (isNumber(hailDiameterMm) ? clamp(0.85 + hailDiameterMm / 30, 0.85, 3.1) : 1.5) : 0.83,
            fill: "var(--home-snow-mark, #e6f0ff)", stroke: "var(--home-snow-outline, #31679a)", "stroke-width": ".9" }));
        } else if (["freezingDrizzle", "freezingRain"].includes(precipitation) && i % 2 === 0) {
          path(band, `M${x} ${y}l2 2-2 2-2-2Z`, { fill: "#def3fa", stroke: "#31679a", "stroke-width": "1" });
        } else if (cold && i % 2 === 0) snowflake(band, x, y + 2, 0.87);
        else drop(x, y);
      }
    }
    svg.append(band);
  }
  if (isNumber(hailAccumulationMm) && hailAccumulationMm > 0 && precipitation === "hail") {
    path(svg, "M9 41q4-2 8 0t8 0 8 0l5 1", {
      fill: "none",
      stroke: palette.water,
      "stroke-width": clamp(hailAccumulationMm / 18, 0.85, 3.2),
      "data-hail-accumulation": hailAccumulationMm,
    });
  }
  if (thunder) path(svg, "M25 27l-5 9h5l-2 8 8-11h-5l3-6Z", { fill: palette.sun, stroke: palette.ink, "stroke-width": "1" });
  if (marine) {
    const crest = isNumber(waveHeightM) ? clamp(1.1 + waveHeightM * .58, 1.1, 3.5) : 1.25;
    path(svg, `M25 41.5q2.5 -${crest} 5 0t5 0t5 0`, {
      fill: "none", stroke: "var(--home-marine-ink, #387f9d)", "stroke-width": "1.6", "data-marine": "",
    });
  }
  if (aqi !== null) {
    const color = aqiBand(aqi).color;
    if (airQualityMark === "dot") {
      svg.append(tag("circle", { cx: 42, cy: 7, r: 2.45, fill: color, "data-air-quality": aqi, "data-air-quality-dot": "" }));
    } else {
      svg.append(tag("circle", { cx: 24, cy: 24, r: 22.2, fill: "none", stroke: color, "stroke-width": "2.1", "data-air-quality": aqi }));
    }
    if (airQualityMark !== "dot" && !hasCloud && !celestial && !rainy) {
      const num = tag("text", {
        x: 24,
        y: 26,
        "text-anchor": "middle",
        fill: color,
        "font-size": "13",
        "font-family": "system-ui,sans-serif",
        "font-weight": "750",
      });
      num.textContent = String(aqi);
      svg.append(num);
      const lbl = tag("text", {
        x: 24,
        y: 36,
        "text-anchor": "middle",
        fill: color,
        "font-size": "7",
        "font-family": "system-ui,sans-serif",
      });
      lbl.textContent = "US AQI";
      svg.append(lbl);
    }
  }
  drawWind(svg, { wind, gust, bearing, style, palette, hasHazard, withPrecipitation: rainy && chance !== 0, behindCloud: windyWet ? mainCloud : null });
  if (hasHazard) {
    svg.append(hazardGlyph(hazard, palette, true));
    if (hazardChance !== null) drawHazardChance(svg, hazardChance, palette, true);
  }
  for (const line of svg.querySelectorAll("[stroke-width]"))
    line.setAttribute("stroke-width", String(Number(line.getAttribute("stroke-width")) * style.stroke));
  return svg;
}
