/** Optional daily records. Changing tabs/places is explicit; there is no background polling. */
import { recordsImagery } from "./records-imagery.js";
import { plot } from "./plot.js";
import { weatherIcon } from "./weather-icon.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
let select = () => ({}),
  tab = "surface",
  request,
  body = null,
  activeKey = "",
  targetHour,
  recordedOverride;
const endpoints = {
  surface: ["getSurfaceDay", "getRecordedSurface"],
  storm: ["getStormDay", "getRecordedStormDay"],
  imagery: ["getRasterDay", "getRasterDay"],
  alerts: ["getAlertDay", "getRecordedAlerts"],
  quakes: ["getQuakeDay", "getRecordedQuakeDay"],
};
const formatTime = (value, timezone) =>
  new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(
    new Date(value),
  );
const formatMonth = (value, timezone) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(value));
const imagery = recordsImagery({
  el, formatMonth, select: () => select(), selectedHour: () => targetHour,
  active: () => tab === "imagery" && $("records-pane").open, pane: () => $("records-pane"), refreshRecords,
});
const numeric = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : "—");
const byTime = (a, b) => Date.parse(a.time) - Date.parse(b.time);
export function bindRecords(selection) {
  select = selection;
  $("records-saved").addEventListener("change", () => {
    recordedOverride = $("records-saved").checked;
    refreshRecords();
  });
  $("records-pane").addEventListener("toggle", () => {
    if ($("records-pane").open) load();
    else { request?.abort(); imagery.release(); body = null; }
  });
  for (const b of $("records-tabs").children)
    b.addEventListener("click", () => {
      tab = b.dataset.tab;
      $("records-pane").querySelector("[data-raster-notice]")?.remove();
      for (const child of $("records-tabs").children) child.setAttribute("aria-pressed", String(child === b));
      body = null;
      activeKey = "";
      load();
    });
}
export function updateRecordsHour(x) {
  targetHour = Number.isFinite(x) ? x : undefined;
  if ($("records-pane").open && body && tab === "surface") {
    for (const card of $("records-output").querySelectorAll("[data-surface-current]")) {
      const config = surfaceCards(body).find((c) => c.key === card.dataset.surfaceCurrent);
      if (config) fillCurrent(card, config, select().timezone);
    }
  }
}
export function refreshRecords() {
  body = null;
  activeKey = "";
  if ($("records-pane").open) load();
}
async function load() {
  const { latitude, longitude, date, timezone, recorded, archiveAvailable } = select();
  if (!date) return;
  if (tab === "imagery" && !archiveAvailable) {
    $("records-output").replaceChildren(el("p", "Enable the local image archive to browse saved imagery.", "muted"));
    return;
  }
  const useRecorded = !!archiveAvailable && (recordedOverride ?? recorded);
  $("records-saved-label").hidden = !archiveAvailable || tab === "imagery";
  $("records-saved").checked = useRecorded;
  const endpoint = endpoints[tab][Number(useRecorded)];
  const key = endpoint + "?" + new URLSearchParams({ latitude, longitude, date, timezone });
  if (body && key === activeKey) {
    render();
    return;
  }
  request?.abort();
  request = new AbortController();
  const pending = request;
  imagery.release();
  activeKey = key;
  $("records-output").replaceChildren(el("p", "Loading records…", "muted"));
  try {
    const response = await fetch("./" + key, { signal: pending.signal, cache: "no-store" });
    if (!response.ok) throw new Error("Couldn’t load these records.");
    const result = await response.json();
    if (request !== pending) return;
    body = result;
    render();
  } catch (error) {
    if (!pending.signal.aborted) $("records-output").replaceChildren(el("p", error.message, "muted"));
  }
}

function surfaceCards(data) {
  const snow = data.snow?.points ?? [];
  const snowModel = "Open-Meteo modeled snow depth";
  const snowCover = snow.some((p) => p.coverSource) ? snow.find((p) => p.coverSource).coverSource : "NASA modeled snow cover";
  const fog = data.fog?.points ?? [];
  return [
    {
      key: "snow-cover",
      name: "Snow cover",
      source: snowCover,
      pts: snow,
      read: (p) => p.coverPercent,
      unit: "%",
      maxGap: 90 * 60000,
      captured: data.snow?.capturedAt,
    },
    {
      key: "snow-depth",
      name: "Snow depth",
      source: snowModel,
      pts: snow,
      read: (p) => (Number.isFinite(p.depthM) ? p.depthM * 100 : null),
      unit: " cm",
      maxGap: 90 * 60000,
      captured: data.snow?.capturedAt,
    },
    {
      key: "river",
      name: "River stage",
      source: data.river?.station ?? "USGS gauge",
      pts: data.river?.points ?? [],
      read: (p) => p.stageFt,
      unit: " ft",
      maxGap: 90 * 60000,
      note: "Height above the gauge datum, not water depth over land.",
      captured: data.river?.capturedAt,
    },
    {
      key: "fog",
      name: "Visibility & fog",
      source: data.fog?.station ?? "Airport METAR",
      pts: fog,
      read: (p) => p.visibilityKm,
      unit: " km",
      maxGap: 100 * 60000,
      sub: (p) =>
        p.fog === true
          ? "Fog reported" + (p.code ? " (" + p.code + ")" : "")
          : p.fog === false
            ? "No fog code reported"
            : "Fog not reported by source",
      captured: data.fog?.capturedAt,
    },
  ];
}
function fillCurrent(node, card, timezone) {
  const available = card.pts.filter((p) => Number.isFinite(card.read(p)) || (card.key === "fog" && p.fog === true));
  const samples = available
    .slice()
    .sort((a, b) =>
      targetHour === undefined ? byTime(b, a) : Math.abs(Date.parse(a.time) - targetHour) - Math.abs(Date.parse(b.time) - targetHour),
    );
  const nearest = samples[0];
  if (!nearest || (targetHour !== undefined && Math.abs(Date.parse(nearest.time) - targetHour) > card.maxGap)) {
    node.replaceChildren(
      el("strong", "—"),
      el("small", nearest ? "No reading near the selected hour" : "No reading for this date", "muted"),
    );
    return;
  }
  const value = card.read(nearest);
  const message = [formatTime(nearest.time, timezone), card.sub?.(nearest)].filter(Boolean).join(" · ");
  node.replaceChildren(
    el("strong", Number.isFinite(value) ? numeric(value, card.key === "river" ? 2 : 1) + card.unit : "Visibility not reported"),
    el("small", message, "muted"),
  );
}
function renderSurface(root, data, timezone) {
  const cards = el("div", undefined, "records-cards");
  for (const c of surfaceCards(data)) {
    const card = el("section", undefined, "record-card"),
      current = el("p", undefined, "record-current"),
      captured = data.recorded && c.captured;
    current.dataset.surfaceCurrent = c.key;
    fillCurrent(current, c, timezone);
    card.append(el("h3", c.name), el("p", c.source, "muted"), current);
    if (captured) card.append(el("p", "Saved " + formatMonth(c.captured, timezone), "muted"));
    if (c.note) card.append(el("p", c.note, "muted"));
    const values = c.pts.filter((x) => Number.isFinite(c.read(x)) || (c.key === "fog" && x.fog === true));
    if (values.length) {
      const button = el("button", "Daily readings", "secondary");
      button.type = "button";
      button.onclick = () => openSeries(c, values, timezone);
      card.append(button);
    }
    cards.append(card);
  }
  root.append(cards);
}
function openSeries(c, values, timezone) {
  const dialog = $("record-series-modal"),
    list = $("record-series-values");
  $("record-series-title").textContent = c.name;
  $("record-series-credit").textContent = [c.source, c.note].filter(Boolean).join(" · ");
  list.replaceChildren(
    ...values
      .slice(-250)
      .map((p) =>
        el(
          "li",
          formatTime(p.time, timezone) + " · " + numeric(c.read(p), c.key === "river" ? 2 : 1) + c.unit + (c.sub ? " · " + c.sub(p) : ""),
        ),
      ),
  );
  dialog.showModal();
  const points = values
    .filter((p) => Number.isFinite(c.read(p)))
    .sort(byTime)
    .map((p) => ({ x: Date.parse(p.time), y: c.read(p) }));
  plot($("record-series-chart"), [{ id: c.key, kind: "station", color: "#176956", points }], {
    axis: points.map((p) => p.x),
    formatX: (x) => new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric" }).format(new Date(x)),
    formatY: (x) => numeric(x),
    title: c.name + " for the selected local date",
  });
}
function renderStorm(root, data, timezone) {
  const groups = [];
  if (data.hail) groups.push({ title: "NOAA hail reports", points: data.hail.points, icon: "hail" });
  if (data.tornado) groups.push({ title: "Preliminary tornado reports", points: data.tornado.points, icon: "tornado" });
  if (data.lightning)
    groups.push({
      title:
        {
          "ground-strike": "Ground strike records",
          "satellite-flash": "Satellite flash detections",
          "impact-report": "Lightning impact reports",
        }[data.lightning.kind] ?? "Lightning reports",
      points: data.lightning.points,
      icon: "lightning",
    });
  for (const [kind, name, icon] of [
    ["lightning-strike", "Imported ground-strike records", "lightning"],
    ["tornado-observation", "Imported tornado records", "tornado"],
    ["hail-observation", "Imported hail observations", "hail"],
    ["hail-forecast", "Imported hail forecasts", "hail"],
  ]) {
    const points = (data.local ?? []).filter((p) => p.kind === kind);
    if (points.length) groups.push({ title: name, points, icon, total: points[0].count });
  }
  if (!groups.length)
    root.append(
      el("p", data.future ? "No storm observations for a future time." : "No records returned from the available sources.", "muted"),
    );
  for (const g of groups) {
    const section = el("section", undefined, "record-group");
    const title = el("h3", (g.total ?? g.points.length) + " · " + g.title);
    const svg =
      g.icon === "tornado"
        ? weatherIcon({ hazard: "tornado", hazardOnly: true })
        : weatherIcon({ condition: g.icon === "hail" ? "hail" : "thunder" });
    if (svg) title.prepend(svg);
    section.append(title);
    const list = el("ul", undefined, "report-list");
    for (const p of g.points) {
      const parts = [formatMonth(p.time, timezone)];
      if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) parts.push(p.latitude.toFixed(3) + ", " + p.longitude.toFixed(3));
      if (Number.isFinite(p.diameterMm)) parts.push(numeric(p.diameterMm) + " mm diameter");
      if (Number.isFinite(p.accumulationMm)) parts.push(numeric(p.accumulationMm) + " mm accumulation");
      if (p.issuedAt) parts.push("issued " + formatMonth(p.issuedAt, timezone));
      if (p.source) parts.push(p.source);
      const li = el("li", parts.join(" · "));
      if (g.icon === "hail" && (Number.isFinite(p.diameterMm) || Number.isFinite(p.accumulationMm)))
        li.prepend(
          weatherIcon({
            condition: "hail",
            hailDiameterMm: p.diameterMm,
            hailAccumulationMm: p.accumulationMm,
          }),
        );
      if (p.details) li.append(el("small", p.details, "muted"));
      list.append(li);
    }
    if (g.points.length) section.append(list);
    root.append(section);
  }
  root.append(
    el(
      "p",
      "Counts are reports or imported records, not necessarily distinct events. A missing hail size or accumulation is unknown.",
      "muted",
    ),
  );
}
function renderAlerts(root, data, timezone) {
  const reports = data.alerts ?? [];
  if (!reports.length) {
    root.append(el("p", "No applicable notices returned. This is not an exhaustive warning or evacuation feed.", "muted"));
    return;
  }
  for (const report of reports) {
    const section = el("section", undefined, "record-group");
    section.append(el("h3", report.title));
    const timing = [
      "Issued " + formatMonth(report.issuedAt, timezone),
      report.effectiveAt ? "starts " + formatMonth(report.effectiveAt, timezone) : "",
      report.expiresAt ? "ends " + formatMonth(report.expiresAt, timezone) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    section.append(
      el("p", (report.kind === "evacuation" ? "Evacuation notice" : "Weather alert") + " · " + report.source, "muted"),
      el("p", timing, "muted"),
    );
    if (report.areas?.length) section.append(el("p", report.areas.join(" · ")));
    if (Number.isFinite(report.maxHailDiameterMm))
      section.append(el("p", "Expected maximum hail diameter: " + numeric(report.maxHailDiameterMm) + " mm (warning estimate).", "muted"));
    if (report.geometry) {
      const button = el("button", "Affected area", "secondary");
      button.type = "button";
      button.onclick = () => openAlertShape(report);
      section.append(button);
    }
    root.append(section);
  }
  root.append(el("p", "Archived notices are not a current safety feed. Follow the issuing authority for current instructions.", "muted"));
}
function openAlertShape(report) {
  const svgNS = "http://www.w3.org/2000/svg",
    target = $("record-series-chart"),
    dialog = $("record-series-modal");
  $("record-series-title").textContent = report.title;
  $("record-series-credit").textContent = "Reported affected region, without a basemap · " + report.source;
  $("record-series-values").replaceChildren(...(report.areas ?? []).map((area) => el("li", area)));
  const rings = (report.geometry.type === "Polygon" ? [report.geometry.coordinates] : report.geometry.coordinates).flat();
  const start = rings[0]?.[0]?.[0] ?? 0;
  const valid = rings.map((r) => r.map(([lon, lat]) => [start + ((lon - start + 540) % 360) - 180, lat]));
  const flat = valid.flat(),
    xs = flat.map((p) => p[0]),
    ys = flat.map((p) => p[1]),
    minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const aspect = Math.cos(((minY + maxY) * Math.PI) / 360);
  const scale = Math.min(270 / (Math.max(0.0001, maxX - minX) * Math.max(0.01, aspect)), 160 / Math.max(0.0001, maxY - minY));
  const svg = document.createElementNS(svgNS, "svg"),
    shape = document.createElementNS(svgNS, "path");
  svg.setAttribute("viewBox", "0 0 300 190");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Affected region outline");
  shape.setAttribute(
    "d",
    valid
      .map(
        (r) =>
          "M" +
          r
            .map(([x, y]) =>
              [150 + (x - (minX + maxX) / 2) * Math.max(0.01, aspect) * scale, 95 - (y - (minY + maxY) / 2) * scale].join(","),
            )
            .join("L") +
          "Z",
      )
      .join(" "),
  );
  shape.setAttribute("fill", "#f4cfc3");
  shape.setAttribute("stroke", "#a5362a");
  shape.setAttribute("stroke-width", "2");
  shape.setAttribute("fill-rule", "evenodd");
  svg.append(shape);
  target.replaceChildren(svg);
  dialog.showModal();
}
function renderQuakes(root, data, timezone) {
  if (data.future) {
    root.append(el("p", "This is an earthquake catalog, not a forecast.", "muted"));
    return;
  }
  if (!data.source) {
    root.append(el("p", "No saved earthquake catalog for this date.", "muted"));
    return;
  }
  root.append(el("h3", data.points.length + " recorded " + (data.points.length === 1 ? "earthquake" : "earthquakes")));
  root.append(el("p", data.source + " · Magnitude 1.0+, within 150 km. The catalog can be revised.", "muted"));
  if (!data.points.length) {
    root.append(el("p", "No events returned for this date and area.", "muted"));
    return;
  }
  const list = el("ul", undefined, "report-list");
  for (const q of data.points) {
    const li = el("li", q.details || "Catalog earthquake");
    li.append(
      el(
        "small",
        [
          formatMonth(q.time, timezone),
          "M " + numeric(q.magnitude),
          numeric(q.depthKm) + " km depth",
          q.latitude.toFixed(3) + ", " + q.longitude.toFixed(3),
        ].join(" · "),
        "muted",
      ),
    );
    list.append(li);
  }
  root.append(list);
}
function render() {
  const root = $("records-output"),
    timezone = select().timezone;
  imagery.release();
  root.replaceChildren();
  if (tab === "surface") renderSurface(root, body, timezone);
  else if (tab === "storm") renderStorm(root, body, timezone);
  else if (tab === "imagery") imagery.render(root, body, timezone);
  else if (tab === "alerts") renderAlerts(root, body, timezone);
  else if (tab === "quakes") renderQuakes(root, body, timezone);
  for (const note of body.errors ?? []) root.append(el("p", note, "muted"));
}
