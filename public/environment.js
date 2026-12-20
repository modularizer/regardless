/** On-demand environmental context. Source provenance never travels on a different model's icon. */
import { plot } from "./plot.js";
import { weatherIcon } from "./weather-icon.js";
import { aqiBand, readIconStyle, iconStyle } from "./icon-style.js";

const $ = (id) => document.getElementById(id);
let data = null,
  currentKey = "",
  active;
let selection = () => ({});
let selectedHour;
let retry = false;
const areaFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
function openFireArea(fire, points, timezone) {
  const dialog = $("fire-area-modal"),
    target = $("fire-area-chart"),
    list = $("fire-area-readings");
  $("fire-area-title").textContent = fire.title;
  list.replaceChildren(
    ...points
      .slice()
      .reverse()
      .map((p) => element("li", readable(p.at, timezone) + " · " + areaFormat.format(p.acres) + " acres")),
  );
  dialog.showModal();
  const chartPoints = points.map((p) => ({ x: Date.parse(p.at), y: p.acres }));
  plot(target, [{ id: fire.id, kind: "reported", color: "#a5362a", points: chartPoints }], {
    axis: chartPoints.map((p) => p.x),
    formatX: (x) => new Intl.DateTimeFormat(undefined, { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(x)),
    formatY: (y) => areaFormat.format(Math.max(0, y)),
    title: "Reported burned acreage for " + fire.title,
  });
}
const readable = (value, timezone) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(value));
function style() {
  try {
    return readIconStyle(window.localStorage);
  } catch {
    return iconStyle();
  }
}
function element(tag, text, cls) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
export function bindEnvironment(select) {
  selection = select;
  $("environment-pane").addEventListener("toggle", () => {
    if ($("environment-pane").open) requestEnvironment();
    else {
      active?.abort();
      active = undefined;
    }
  });
}
export function setEnvironmentHour(value) {
  selectedHour = Number.isFinite(value) ? value : undefined;
  if ($("environment-pane").open) renderEnvironment();
}
export function refreshEnvironment() {
  data = null;
  currentKey = "";
  retry = true;
  requestEnvironment();
}
async function requestEnvironment() {
  if (!$("environment-pane").open) return;
  const { latitude, longitude, timezone, date, recorded } = selection();
  if (!date) return;
  const endpoint = recorded ? "getRecordedEnvironment" : "getEnvironmentDay";
  const key = endpoint + "?" + new URLSearchParams({ latitude, longitude, timezone, date });
  if (!retry && key === currentKey && data) {
    renderEnvironment();
    return;
  }
  retry = false;
  active?.abort();
  const controller = new AbortController();
  active = controller;
  data = null;
  currentKey = key;
  $("environment-body").replaceChildren(element("p", "Loading air quality and fire reports…", "muted"));
  try {
    const response = await fetch("./" + key, { signal: controller.signal });
    if (!response.ok) throw new Error("Environment data unavailable");
    const body = await response.json();
    if (active !== controller) return;
    data = body;
    renderEnvironment();
  } catch {
    if (!controller.signal.aborted) $("environment-body").replaceChildren(element("p", "Couldn’t load environmental context.", "muted"));
  }
}
function renderEnvironment() {
  if (!data) return;
  const { timezone } = selection(),
    body = $("environment-body"),
    localeTime = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const air = element("section"),
    fires = element("section");
  const picked =
    selectedHour === undefined ? data.air?.points[0] : (data.air?.points ?? []).find((p) => Date.parse(p.time) === selectedHour);
  air.append(element("h3", "Air quality"));
  if (picked) {
    const badge = element("div", "", "environment-card");
    const band = aqiBand(picked.aqi);
    const svg = weatherIcon({ airQualityIndex: picked.aqi }, "metric", style());
    if (svg) badge.append(svg);
    const text = element("div");
    text.append(
      element("strong", band ? band.label : "AQI unavailable"),
      element("p", "CAMS model estimate at " + localeTime.format(new Date(picked.time)), "muted"),
    );
    if (picked.pm25 !== null || picked.pm10 !== null) {
      const pm = [
        picked.pm25 !== null ? "PM2.5 " + picked.pm25.toFixed(1) : "",
        picked.pm10 !== null ? "PM10 " + picked.pm10.toFixed(1) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      text.append(element("p", pm + " µg/m³", "muted"));
    }
    badge.append(text);
    air.append(badge);
  } else {
    air.append(
      element(
        "p",
        data.errors?.includes("Air-quality data unavailable.")
          ? "Air-quality data unavailable."
          : data.recorded
            ? "No saved air-quality value for this hour."
            : "No modeled air-quality value for this hour.",
        "muted",
      ),
    );
  }
  if (data.recorded && data.air?.capturedAt) air.append(element("p", "Recorded " + readable(data.air.capturedAt, timezone), "muted"));
  fires.append(element("h3", "Reported fires"));
  const cutoff = selectedHour ?? Infinity;
  const reports = (data.fires?.reports ?? []).filter((f) => Date.parse(f.at) <= cutoff);
  if (reports.length) {
    const list = element("ul", "", "fire-reports");
    for (const fire of reports) {
      const li = element("li");
      const area = (fire.areaHistory ?? []).filter((p) => Date.parse(p.at) <= cutoff);
      const last = area.at(-1);
      const line = element(
        "small",
        fire.distanceKm + " km · " + readable(fire.at, timezone) + (last ? " · " + areaFormat.format(last.acres) + " acres" : ""),
        "muted",
      );
      if (last) {
        const button = element("button", fire.title, "fire-area-link");
        button.type = "button";
        button.setAttribute("aria-label", "Reported acreage for " + fire.title);
        button.onclick = () => openFireArea(fire, area, timezone);
        li.append(button, line);
      } else li.append(element("span", fire.title), line);
      list.append(li);
    }
    const badge = element("div", "", "environment-card");
    badge.append(weatherIcon({ hazard: "wildfire", hazardOnly: true }, "metric", style()), list);
    fires.append(badge);
  } else {
    fires.append(
      element(
        "p",
        data.future ? "No fire predictions." : data.fires ? "No nearby reports returned for this time." : "Fire reports unavailable.",
        "muted",
      ),
    );
  }
  if (data.recorded && data.fires?.capturedAt) fires.append(element("p", "Recorded " + readable(data.fires.capturedAt, timezone), "muted"));
  fires.append(element("p", "NASA EONET · up to 150 km, past 7 days. Reports don’t show where smoke is.", "muted"));
  body.replaceChildren(air, fires);
}
