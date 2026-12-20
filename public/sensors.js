/** On-demand setup and local archive reads. Device connections stay server-side. */
const $ = (id) => document.getElementById(id);
const providers = {
  thermostat: {
    panel: $("sensor-thermostat-panel"),
    label: "Daikin",
    test: "testThermostat",
    save: "saveThermostat",
    read: "readThermostat",
    history: "thermostatHistory",
  },
  homeAssistant: {
    panel: $("sensor-ha-panel"),
    label: "Home Assistant",
    test: "testHomeAssistant",
    save: "saveHomeAssistant",
    read: "readHomeAssistant",
    history: "homeAssistantHistory",
  },
  sensors: { panel: $("sensor-import-panel"), label: "File import", history: "localSensorHistory" },
};
const latest = new Map();
const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const localHeaders = { Accept: "application/json", "X-Regardless-Local": "1" };
const archiveNotice = $("sensors-availability");
const savedStatus = $("saved-sensors-status");
const savedSources = $("saved-sensors");
let loading = false;
let archiveEnabled = false;

function node(tag, text, cls) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  if (cls) value.className = cls;
  return value;
}

function report(target, text, error = false) {
  target.textContent = text;
  target.dataset.error = String(error);
}

function time(input) {
  const instant = typeof input === "string" ? Date.parse(input) : NaN;
  return Number.isFinite(instant) ? clock.format(instant) + " UTC" : "Time not supplied";
}

function rendered(number, unit) {
  if (typeof number === "string" && number && Number.isNaN(Number(number))) return number;
  return Number.isFinite(number) ? num.format(number) + (unit ? " " + unit : "") : "—";
}

async function api(name, data) {
  const response = await fetch("./" + name, {
    cache: "no-store",
    credentials: "same-origin",
    headers: data === undefined ? localHeaders : { ...localHeaders, "Content-Type": "application/json" },
    ...(data === undefined ? {} : { method: "POST", body: JSON.stringify(data) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      typeof result?.error === "string" && result.error.length <= 200 && !/bearer\s+[^\s]+/i.test(result.error) ? result.error : "";
    const error = new Error(detail || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  if (!result || typeof result !== "object") throw new Error("Unexpected server response.");
  return result;
}

function fieldRows(reading, source) {
  if (source === "homeAssistant") {
    return [[reading.deviceClass?.replaceAll("_", " ") || "Sensor value", reading.value, reading.unit]];
  }
  const rows = [
    ["Temperature", reading.temperatureC, "°C"],
    ["Humidity", reading.humidityPct, "%"],
  ];
  if (source === "thermostat" && typeof reading.state === "string") rows.push(["System state", reading.state]);
  if (source === "sensors") {
    const extra = [
      ["Pressure", reading.pressureHpa, "hPa"],
      ["Wind", reading.windSpeedKmh, "km/h"],
      ["Precipitation", reading.precipitationMm, "mm"],
      ["Soil moisture", reading.soilMoisturePct, "%"],
      ["Carbon dioxide", reading.co2Ppm, "ppm"],
      ["PM2.5", reading.pm25UgM3, "µg/m³"],
    ];
    rows.push(...extra.filter(([, value]) => Number.isFinite(value)));
  }
  return rows;
}

function readingCard(target, source, result, title) {
  const reading = result.reading;
  if (!reading) {
    target.hidden = true;
    target.replaceChildren();
    return;
  }
  const head = node("div", undefined, "sensor-preview-head");
  head.append(node("strong", title), node("small", time(reading.observedAt), "muted"));
  const metrics = node("div", undefined, "sensor-metrics");
  for (const [label, value, unit] of fieldRows(reading, source)) {
    const item = node("div", undefined, "sensor-metric");
    item.append(node("span", label), node("strong", rendered(value, unit)));
    metrics.append(item);
  }
  const details =
    source === "thermostat"
      ? [result.brand, result.model, result.firmware && "firmware " + result.firmware]
      : source === "homeAssistant"
        ? [result.entityId]
        : [result.placement];
  const context = details.filter(Boolean);
  if (source === "homeAssistant" && reading.recordedAt && !title.startsWith("Test")) {
    context.push("Captured " + time(reading.recordedAt));
  }
  target.replaceChildren(head, metrics, node("p", context.join(" · "), "muted"));
  target.hidden = false;
}

function inputs(form) {
  const fields = new FormData(form);
  const data = { ip: String(fields.get("ip")).trim() };
  if (fields.get("port") !== "") data.port = Number(fields.get("port"));
  if (String(fields.get("label") ?? "").trim()) data.label = String(fields.get("label")).trim();
  if (fields.has("protocol")) data.protocol = fields.get("protocol");
  if (fields.has("entityId")) data.entityId = String(fields.get("entityId")).trim();
  return data;
}

function bindSetup(source, config) {
  const form = config.panel.querySelector("form");
  const fieldset = form.querySelector("fieldset");
  const connect = form.querySelector("[data-connect]");
  const status = config.panel.querySelector("[data-status]");
  const preview = config.panel.querySelector("[data-preview]");
  let tested;
  const reset = () => {
    tested = undefined;
    connect.disabled = true;
    preview.hidden = true;
  };
  form.addEventListener("input", () => {
    reset();
    report(status, "");
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!archiveEnabled || fieldset.disabled) return;
    const data = inputs(form);
    reset();
    fieldset.disabled = true;
    report(status, "Testing from the Regardless server…");
    try {
      const result = await api(config.test, data);
      if (!result.reading) throw new Error("The server returned no reading.");
      readingCard(preview, source, result, "Test reading · separate from sensor history");
      tested = JSON.stringify(data);
      connect.disabled = false;
      report(status, "Connection worked. Save this source to start its history.");
    } catch (error) {
      report(status, error.message, true);
    } finally {
      fieldset.disabled = !archiveEnabled;
    }
  });
  connect.addEventListener("click", async () => {
    if (!archiveEnabled || fieldset.disabled || !form.reportValidity()) return;
    const data = inputs(form);
    if (tested !== JSON.stringify(data)) {
      reset();
      report(status, "Test this configuration first.", true);
      return;
    }
    fieldset.disabled = true;
    report(status, "Saving source and first reading…");
    try {
      const result = await api(config.save, data);
      if (typeof result.id !== "string" || !result.reading) throw new Error("The server did not confirm the save.");
      latest.set(source + ":" + result.id, result);
      readingCard(preview, source, result, "First saved reading");
      report(status, "Source and first reading saved.");
      tested = undefined;
      connect.disabled = true;
      await listSources();
    } catch (error) {
      report(status, error.message, true);
    } finally {
      fieldset.disabled = !archiveEnabled;
    }
  });
}

function historyDate(reading) {
  return reading.observedAt || reading.reading?.observedAt;
}

function renderHistory(target, readings, source) {
  target.replaceChildren();
  if (!readings.length) {
    target.append(node("p", "No recorded readings yet.", "muted"));
    return;
  }
  const wrap = node("div", undefined, "table-wrap");
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", "Reading history");
  const table = node("table");
  table.append(node("caption", "Saved readings"));
  const header = table.createTHead().insertRow();
  const headings =
    source === "homeAssistant"
      ? ["Reported (UTC)", "Reading"]
      : ["Observed (UTC)", "Temp.", "Humidity", ...(source === "thermostat" ? ["State"] : ["Other"])];
  for (const label of headings) {
    const th = node("th", label);
    th.scope = "col";
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of readings) {
    const reading = row.reading ?? row;
    const tr = body.insertRow();
    const values =
      source === "homeAssistant"
        ? [rendered(reading.value, reading.unit)]
        : [
            rendered(reading.temperatureC, "°C"),
            rendered(reading.humidityPct, "%"),
            source === "thermostat"
              ? (reading.state ?? "—")
              : fieldRows(reading, source)
                  .slice(2)
                  .map(([label, value, unit]) => label + " " + rendered(value, unit))
                  .join(" · ") || "—",
          ];
    tr.append(node("td", time(historyDate(row))), ...values.map((value) => node("td", value)));
  }
  wrap.append(table);
  target.append(wrap);
}

function sourceCard(source, row) {
  const config = providers[source];
  const id = row.id;
  const card = node("article", undefined, "sensor-saved-source");
  const name = row.label || row.entityId || row.model || config.label;
  card.append(node("h3", name), node("p", [config.label, row.placement, row.entityId].filter(Boolean).join(" · "), "muted"));
  const preview = node("div", undefined, "sensor-preview");
  readingCard(preview, source, latest.get(source + ":" + id) || row, "Last saved reading");
  card.append(preview);
  const actions = node("div", undefined, "sensor-actions");
  const progress = node("p", "", "sensor-feedback");
  progress.setAttribute("role", "status");
  const history = node("details", undefined, "sensor-help");
  const historyBody = node("div");
  history.append(node("summary", "Reading history"), historyBody);
  const refreshLog = async () => {
    historyBody.replaceChildren(node("p", "Loading history…", "muted"));
    try {
      const result = await api(config.history + "?" + new URLSearchParams({ id }));
      if (!Array.isArray(result.readings)) throw new Error("Unexpected history response.");
      renderHistory(historyBody, result.readings, source);
    } catch (error) {
      historyBody.replaceChildren(node("p", error.message, "muted"));
    }
  };
  if (config.read) {
    const read = node("button", "Refresh reading", "secondary");
    read.type = "button";
    read.setAttribute("aria-label", "Refresh reading for " + name);
    read.addEventListener("click", async () => {
      read.disabled = true;
      report(progress, "Reading source…");
      try {
        const result = await api(config.read, { id });
        if (!result.reading) throw new Error("The server returned no reading.");
        latest.set(source + ":" + id, result);
        readingCard(preview, source, result, "Last saved reading");
        report(progress, "Reading saved.");
        if (history.open) await refreshLog();
      } catch (error) {
        report(progress, error.message, true);
      } finally {
        read.disabled = false;
      }
    });
    actions.append(read);
    card.append(actions, progress);
  }
  history.addEventListener("toggle", () => {
    if (history.open) void refreshLog();
  });
  card.append(history);
  return card;
}

function availability(value) {
  archiveEnabled = value;
  for (const { panel } of Object.values(providers)) panel.querySelector("fieldset").disabled = !value;
}

async function listSources() {
  if (loading) return;
  loading = true;
  $("sensor-reload").disabled = true;
  savedStatus.textContent = "Loading saved sources…";
  try {
    const result = await api("localSensors");
    if (!Array.isArray(result.thermostats) || !Array.isArray(result.homeAssistant)) throw new Error("Unexpected source list.");
    const collections = { thermostat: result.thermostats, homeAssistant: result.homeAssistant, sensors: result.sensors ?? [] };
    const rows = Object.entries(collections).flatMap(([source, items]) =>
      items.filter((row) => typeof row.id === "string").map((row) => sourceCard(source, row)),
    );
    savedSources.replaceChildren(...rows);
    savedStatus.textContent = rows.length ? "" : "No sources saved yet.";
    archiveNotice.hidden = true;
    availability(true);
  } catch (error) {
    availability(false);
    savedSources.replaceChildren();
    savedStatus.textContent = "Couldn’t load saved sources.";
    archiveNotice.textContent = [403, 404, 503].includes(error.status)
      ? "Open a Regardless instance with the local archive enabled to connect or import sensors."
      : error.message;
    archiveNotice.hidden = false;
  } finally {
    loading = false;
    $("sensor-reload").disabled = false;
  }
}

$("sensor-import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const status = providers.sensors.panel.querySelector("[data-status]");
  const fieldset = form.querySelector("fieldset");
  if (!archiveEnabled || fieldset.disabled) return;
  const file = $("sensor-file").files?.[0];
  if (!file) return;
  if (file.size > 128 * 1024) {
    report(status, "Choose a JSON file no larger than 128 KB.", true);
    return;
  }
  fieldset.disabled = true;
  report(status, "Reading your JSON file…");
  try {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error("The file isn't valid JSON.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.readings) || !data.readings.length) {
      throw new Error("Include a source setup and at least one reading. See the example file.");
    }
    const result = await api("importLocalSensor", data);
    if (!Number.isInteger(result.inserted) || !Number.isInteger(result.duplicates)) {
      throw new Error("The server did not confirm the import.");
    }
    const message = result.inserted + " " + (result.inserted === 1 ? "reading" : "readings") + " saved.";
    report(status, result.duplicates ? message + " " + result.duplicates + " already in the archive." : message);
    form.reset();
    await listSources();
  } catch (error) {
    report(status, error.message, true);
  } finally {
    fieldset.disabled = !archiveEnabled;
  }
});

document.querySelectorAll("[data-provider]").forEach((button) => {
  button.addEventListener("click", () => {
    for (const [name, { panel }] of Object.entries(providers)) panel.hidden = name !== button.dataset.provider;
    document.querySelectorAll("[data-provider]").forEach((control) => control.setAttribute("aria-pressed", String(control === button)));
  });
});

bindSetup("thermostat", providers.thermostat);
bindSetup("homeAssistant", providers.homeAssistant);
$("sensor-reload").addEventListener("click", () => void listSources());
availability(false);
void listSources();
