/** Interactive weather and style controls for the shared renderer, with SVG export. */
import { weatherIcon, weatherIconLabels } from "./weather-icon.js";
import { hazardLabels } from "./icon-hazards.js";
import { iconPalettes, iconStyle, readIconStyle, saveIconStyle, windFrom, windSummary } from "./icon-style.js";

const $ = (id) => document.getElementById(id);
const out = (id, text) => {
  $(id).textContent = text;
};
const elements = {
  palette: $("palette"),
  texture: $("texture"),
  background: $("background"),
  windDisplay: $("wind-display"),
  stroke: $("stroke"),
  size: $("size"),
};
let output = null,
  accent = null,
  paper = null;
const select = $("condition"),
  hazard = $("hazard");
select.replaceChildren(...Object.entries(weatherIconLabels).map(([code, label]) => new Option(label, code)));
hazard.replaceChildren(new Option("None", ""), ...Object.entries(hazardLabels).map(([code, label]) => new Option(label, code)));
elements.palette.replaceChildren(...Object.entries(iconPalettes).map(([code, theme]) => new Option(theme.label, code)));
select.value = "showers";
let initialized;
try {
  initialized = readIconStyle(window.localStorage);
} catch {
  initialized = iconStyle();
}
setStyle(initialized);
function setStyle(style) {
  for (const [key, element] of Object.entries(elements)) element.value = style[key];
  accent = style.accent;
  paper = style.paper;
  syncColors();
}
function syncColors() {
  const theme = iconPalettes[elements.palette.value];
  $("accent").value = accent ?? theme.water;
  $("paper").value = paper ?? theme.ground;
}
function settings() {
  return iconStyle({
    palette: elements.palette.value,
    texture: elements.texture.value,
    background: elements.background.value,
    windDisplay: elements.windDisplay.value,
    stroke: Number(elements.stroke.value),
    size: Number(elements.size.value),
    accent,
    paper,
  });
}
function optionalNumber(id) {
  const input = $(id);
  return input.value !== "" && input.validity.valid ? Number(input.value) : undefined;
}
const skyCover = (key) =>
  ["clear", "night"].includes(key)
    ? 0
    : key === "mostlyClear"
      ? 22
      : key.startsWith("partly") || key.endsWith("Showers") || key === "showers"
        ? 45
        : 84;
const rainfall = (key) =>
  ["clear", "night", "mostlyClear", "partlyCloudy", "partlyCloudyNight", "overcast", "fog", "rimeFog"].includes(key)
    ? 0
    : ["heavyRain", "heavySnow", "hail"].includes(key)
      ? 5
      : 1;
function addCard(grid, name, forecast, selectCard) {
  const card = document.createElement("button"),
    caption = document.createElement("span");
  card.type = "button";
  card.className = "icon-swatch";
  caption.textContent = name;
  card.append(weatherIcon(forecast), caption);
  card.addEventListener("click", () => {
    selectCard();
    tab(false);
    draw();
    $("icon-preview").scrollIntoView({ block: "nearest" });
  });
  $(grid).append(card);
}
for (const [condition, name] of Object.entries(weatherIconLabels)) {
  addCard("icon-grid", name, { condition, cloudPercent: skyCover(condition), precipitationMm: rainfall(condition) }, () => {
    select.value = condition;
    hazard.value = "";
    $("hazard-only").checked = false;
    $("cloud").value = skyCover(condition);
    $("rain").value = rainfall(condition);
    for (const id of ["daylight", "precip-type", "visibility", "lightning", "aqi", "hazard-chance", "hail-size", "hail-depth"])
      $(id).value = "";
  });
}
for (const [code, name] of Object.entries(hazardLabels)) {
  addCard("hazard-grid", name, { hazard: code, hazardOnly: true }, () => {
    hazard.value = code;
    $("hazard-only").checked = true;
  });
}
function draw() {
  const light = $("lightning").value,
    condition = select.value;
  const weather = {
    condition,
    daylight: $("daylight").value,
    cloudPercent: Number($("cloud").value),
    precipitationMm: Number($("rain").value),
    windKmh: Number($("wind").value),
    gustKmh: Number($("gust").value),
    windFromDegrees: Number($("bearing").value),
    hazard: hazard.value,
    hazardOnly: $("hazard-only").checked,
    precipType: $("precip-type").value,
    visibilityKm: optionalNumber("visibility"),
    hailDiameterMm: optionalNumber("hail-size"),
    hailAccumulationMm: optionalNumber("hail-depth"),
    precipitationProbability: optionalNumber("chance"),
    hazardProbability: optionalNumber("hazard-chance"),
    lightning: light === "" ? undefined : light === "on",
    airQualityIndex: optionalNumber("aqi"),
  };
  out("cloud-value", weather.cloudPercent + "%");
  out("rain-value", weather.precipitationMm.toFixed(1) + " mm");
  out("wind-value", weather.windKmh + " km/h");
  out("gust-value", weather.gustKmh ? weather.gustKmh + " km/h" : "Not set");
  out("bearing-value", windFrom(weather.windFromDegrees) + " " + weather.windFromDegrees + "°");
  const style = settings();
  out("stroke-value", style.stroke.toFixed(1) + "×");
  output = weatherIcon(weather, "metric", style);
  $("icon-preview").replaceChildren(...(output ? [output] : []));
  out(
    "preview-summary",
    weather.hazard && weather.hazardOnly
      ? hazardLabels[weather.hazard] + " · symbol preview"
      : [
          windSummary(weather),
          weather.precipitationProbability === undefined ? "" : weather.precipitationProbability + "% chance of precipitation",
        ]
          .filter(Boolean)
          .join(" · "),
  );
  $("copy-svg").disabled = $("download-svg").disabled = !output;
}
function tab(style) {
  $("style-controls").hidden = !style;
  $("weather-controls").hidden = style;
  $("style-tab").setAttribute("aria-pressed", String(style));
  $("weather-tab").setAttribute("aria-pressed", String(!style));
}
$("weather-tab").onclick = () => tab(false);
$("style-tab").onclick = () => tab(true);
for (const control of document.querySelectorAll(".icon-editor input,.icon-editor select"))
  control.addEventListener("input", () => {
    if (control.id === "palette") {
      accent = null;
      paper = null;
      syncColors();
    }
    if (control.id === "accent") accent = control.value;
    if (control.id === "paper") paper = control.value;
    if (control.id === "hazard" && !control.value) $("hazard-only").checked = false;
    draw();
  });
$("reset-style").onclick = () => {
  setStyle(iconStyle());
  draw();
  out("icon-status", "Style reset in preview.");
};
$("save-style").onclick = () => {
  try {
    saveIconStyle(window.localStorage, settings());
    out("icon-status", "Dashboard style saved on this browser.");
  } catch {
    out("icon-status", "This browser did not allow saving the style.");
  }
};
function svgSource() {
  return new XMLSerializer().serializeToString(output);
}
$("copy-svg").onclick = async () => {
  try {
    await navigator.clipboard.writeText(svgSource());
    out("icon-status", "SVG copied.");
  } catch {
    out("icon-status", "Clipboard unavailable. Download the SVG instead.");
  }
};
$("download-svg").onclick = () => {
  const blob = new Blob([svgSource()], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "regardless-weather.svg";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 250);
  out("icon-status", "SVG download started.");
};
draw();
