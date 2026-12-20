const get = (id) => document.getElementById(id);
const results = get("marine-results"),
  status = get("marine-status");
let source = "open-meteo-marine",
  product = "water_level",
  busy = false;
let lastScreen = 0;
const fields = [
  ["waveHeightM", "Waves", "m"],
  ["wavePeriodS", "Period", "s"],
  ["waveFromDegrees", "Wave direction from", "°"],
  ["swellHeightM", "Swell", "m"],
  ["swellPeriodS", "Swell period", "s"],
  ["swellFromDegrees", "Swell direction from", "°"],
  ["windWaveHeightM", "Wind waves", "m"],
  ["seaSurfaceTemperatureC", "Sea surface", "°C"],
  ["waterTemperatureC", "Water", "°C"],
  ["seaLevelHeightM", "Water level", "m"],
  ["tideHeightM", "Tide prediction", "m"],
];
const names = {
  "marine-model": "Offshore model",
  water_level: "Measured water level",
  predictions: "Predicted high and low tides",
  water_temperature: "Measured water temperature",
};
function node(tag, value, style) {
  const el = document.createElement(tag);
  el.textContent = value;
  if (style) el.className = style;
  return el;
}
function stamp(value) {
  return new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
function button(label, fn) {
  const el = node("button", label, "secondary");
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
function reset() {
  lastScreen++;
  results.replaceChildren();
  status.textContent = "";
  get("marine-point").hidden = source !== "open-meteo-marine";
  get("marine-noaa").hidden = source !== "noaa-coops";
  for (const b of document.querySelectorAll("[data-source]")) b.setAttribute("aria-pressed", String(b.dataset.source === source));
  for (const b of document.querySelectorAll("[data-product]")) b.setAttribute("aria-pressed", String(b.dataset.product === product));
}
function params(capture) {
  if (source === "open-meteo-marine") {
    const latitude = get("marine-latitude"),
      longitude = get("marine-longitude");
    if (!latitude.value || !longitude.value || !latitude.validity.valid || !longitude.validity.valid)
      throw new Error("Enter valid ocean coordinates.");
    return { source, latitude: latitude.valueAsNumber, longitude: longitude.valueAsNumber };
  }
  const station = get("marine-station").value.trim(),
    date = get("marine-date").value;
  if (!/^\d{7}$/.test(station) || (capture && !date)) throw new Error("Enter a seven-digit NOAA station ID and choose a UTC date to save.");
  return { source, station, product, ...(date ? { date } : {}) };
}
async function run(action) {
  if (busy) return;
  const id = ++lastScreen;
  busy = true;
  for (const control of [get("marine-save"), get("marine-list")]) control.disabled = true;
  status.textContent = "Loading…";
  try {
    const output = await action();
    if (id !== lastScreen) return;
    status.textContent = output.message ?? "";
    output.paint();
  } catch (error) {
    if (id === lastScreen) status.textContent = error.message ?? "Couldn’t load marine data.";
  } finally {
    busy = false;
    for (const control of [get("marine-save"), get("marine-list")]) control.disabled = false;
  }
}
async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Couldn’t load marine data.");
  return body;
}
function renderSeries({ series }) {
  const where = series.station
    ? series.station.name + " (" + series.station.id + ")"
    : "Ocean grid: " + series.location.latitude + ", " + series.location.longitude;
  const info = node("p", where + (series.datum ? " · " + series.datum : "") + " · Retrieved " + stamp(series.retrievedAt));
  const notices = node("p", series.notices.join(" "), "muted");
  const list = node("ul", "", "marine-readings");
  let start = 0,
    batch = 36;
  const more = button("More times", () => append());
  function append() {
    for (const reading of series.readings.slice(start, start + batch)) {
      const values = fields.flatMap(([key, label, unit]) =>
        Number.isFinite(reading[key]) ? [label + " " + reading[key] + " " + unit] : [],
      );
      const li = node("li", "");
      li.append(
        node("strong", stamp(reading.validAt) + (reading.tideStage ? " · " + reading.tideStage : "")),
        node("span", [...values, reading.quality].filter(Boolean).join(" · ")),
      );
      list.append(li);
    }
    start += batch;
    more.hidden = start >= series.readings.length;
  }
  append();
  results.replaceChildren(node("h2", names[series.product] ?? series.product), info, notices, list, more);
}
function renderList({ captures, truncated }) {
  const list = node("ul", "", "marine-saved");
  for (const capture of captures) {
    const item = node("li", "");
    item.append(
      button(
        stamp(capture.retrievedAt) + " · " + (names[capture.product] ?? capture.product),
        () =>
          void run(async () => {
            const item = await request("./marineCapture/" + encodeURIComponent(capture.id));
            return { paint: () => renderSeries(item) };
          }),
      ),
      node("small", stamp(capture.firstValidAt) + " → " + stamp(capture.lastValidAt), "muted"),
    );
    list.append(item);
  }
  results.replaceChildren(
    node("h2", "Saved snapshots"),
    captures.length ? list : node("p", "No saved snapshots for this source and place yet.", "muted"),
  );
  if (truncated) results.append(node("p", "Showing the 100 most recent snapshots.", "muted"));
}
for (const control of document.querySelectorAll("[data-source]"))
  control.addEventListener("click", () => {
    source = control.dataset.source;
    reset();
  });
for (const control of document.querySelectorAll("[data-product]"))
  control.addEventListener("click", () => {
    product = control.dataset.product;
    reset();
  });
get("marine-date").value = new Date().toISOString().slice(0, 10);
get("marine-save").addEventListener(
  "click",
  () =>
    void run(async () => {
      const capture = await request("./saveMarineCapture", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" },
        body: JSON.stringify(params(true)),
      });
      return { message: "Snapshot saved to your local archive.", paint: () => renderSeries(capture) };
    }),
);
get("marine-list").addEventListener(
  "click",
  () =>
    void run(async () => {
      const captures = await request("./marineCaptures?" + new URLSearchParams(params(false)));
      return { paint: () => renderList(captures) };
    }),
);
const locationParams = new URLSearchParams(location.search);
for (const key of ["latitude", "longitude"]) if (locationParams.has(key)) get("marine-" + key).value = locationParams.get(key);
