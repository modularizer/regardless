import { profileFetch } from "./household.js";
/** Compact ephemeris and optional private sky history; no polling. */
const get = (id) => document.getElementById(id);
const dialog = () => get("sky-dialog");
const days = { min: "1900-01-01", max: "2100-12-31" };
const phases = {
  "new-moon": "New moon",
  "waxing-crescent": "Waxing crescent",
  "first-quarter": "First quarter",
  "waxing-gibbous": "Waxing gibbous",
  "full-moon": "Full moon",
  "waning-gibbous": "Waning gibbous",
  "last-quarter": "Last quarter",
  "waning-crescent": "Waning crescent",
};
const sightings = { seen: "Saw aurora", "not-seen": "Looked, no aurora seen", uncertain: "Unsure" };
let selection,
  archiveAvailable,
  summary,
  summaryKey,
  summaryRequest,
  selectedDate,
  current,
  sequence = 0,
  observationSequence = 0,
  auroraSequence = 0,
  observationChoice,
  observationRetry,
  skyHistoryVersion = 0;
const clock = (value, zone) =>
  new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
const stamp = (value, zone) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(value));
const localDay = (value, zone) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
const locTime = (value, zone) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
const shift = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const node = (tag, text = "", style) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (style) el.className = style;
  return el;
};
function place() {
  const { latitude, longitude, timezone } = selection();
  return { latitude, longitude, timezone };
}
function row(date) {
  return { ...place(), date };
}
function key(input) {
  return JSON.stringify(input);
}
async function call(route, input, post = false, signal) {
  const response = await profileFetch(
    "./" + route + (post ? "" : "?" + new URLSearchParams(input)),
    post
      ? { method: "POST", headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" }, body: JSON.stringify(input), signal }
      : { signal },
  );
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "Sky data unavailable. Try again.");
  return result;
}
export const phaseTitle = (moon) => phases[moon?.phase] ?? "Moon unavailable";
export function timeLabel(instant, day, kind) {
  if (instant) return clock(Math.round(Date.parse(instant) / 60_000) * 60_000, day.timezone);
  if (day.sunState === "polar-day") return "All-day sun";
  if (day.sunState === "polar-night") return "No daylight";
  return kind === "rise" ? "No sunrise" : "No sunset";
}
export function moonTrend(moon) {
  const angle = moon?.phaseAngleDegrees;
  if (Number.isFinite(angle)) {
    const degrees = ((angle % 360) + 360) % 360;
    return degrees === 0 || degrees === 180 ? null : degrees < 180 ? "waxing" : "waning";
  }
  if (/^waxing|^first-quarter$/.test(moon?.phase ?? "")) return "waxing";
  if (/^waning|^last-quarter$/.test(moon?.phase ?? "")) return "waning";
  return null;
}

/** Circular limb plus an elliptical terminator. Its signed width is set by the lit fraction. */
export function moonPath(moon) {
  if (!Number.isFinite(moon?.illuminationFraction)) return "";
  const ratio = Math.max(0, Math.min(1, moon.illuminationFraction));
  if (ratio === 0) return "";
  if (ratio === 1) return "M12 2A10 10 0 0 1 12 22A10 10 0 0 1 12 2Z";
  const side = moonTrend(moon) === "waning" ? 0 : 1;
  const limb = `M12 2 A10 10 0 0 ${side} 12 22`;
  if (ratio === 0.5) return limb + " L12 2 Z";
  const curve = Math.abs(1 - 2 * ratio) * 10;
  return `${limb} A${curve.toFixed(6)} 10 0 0 ${ratio > 0.5 ? side : 1 - side} 12 2 Z`;
}

export function moonPhaseDescription(moon) {
  const title = phaseTitle(moon);
  const trend = moonTrend(moon);
  const percent = Number.isFinite(moon?.illuminationFraction)
    ? new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(moon.illuminationFraction) + " illuminated at noon"
    : "";
  return [title, percent, trend && !title.toLowerCase().startsWith(trend) ? trend : ""].filter(Boolean).join(", ");
}

function displaySummary(day) {
  get("sky-rise").textContent = day ? timeLabel(day.sunriseAt, day, "rise") : "—";
  get("sky-set").textContent = day ? timeLabel(day.sunsetAt, day, "set") : "—";
  get("sky-phase").textContent = day ? phaseTitle(day.moon) : "—";
  get("sky-moon-shape").setAttribute("d", moonPath(day?.moon));
}
export async function refreshSky() {
  const select = selection?.(),
    input = select?.date && row(select.date);
  if (!input) return;
  const requested = key(input);
  if (requested === summaryKey && (summary || summaryRequest)) return;
  summaryRequest?.abort();
  const ctrl = new AbortController();
  summaryRequest = ctrl;
  summary = undefined;
  summaryKey = requested;
  displaySummary();
  try {
    const day = await call("astronomyDay", input, false, ctrl.signal);
    if (!ctrl.signal.aborted) {
      summary = day;
      displaySummary(day);
    }
  } catch {
    if (!ctrl.signal.aborted) displaySummary();
  } finally {
    if (summaryRequest === ctrl) summaryRequest = undefined;
  }
}
export function moonGraphic(moon, { showTrend = false } = {}) {
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  const trend = showTrend ? moonTrend(moon) : null;
  svg.setAttribute("viewBox", showTrend ? "0 0 34 24" : "0 0 24 24");
  svg.classList.toggle("home-moon-phase-glyph", showTrend);
  svg.setAttribute("aria-hidden", "true");
  const disc = document.createElementNS(ns, "circle"),
    lit = document.createElementNS(ns, "path");
  for (const [key, val] of Object.entries({ cx: 12, cy: 12, r: 10, fill: "#263650", stroke: "#929bb6", "stroke-width": 0.15 }))
    disc.setAttribute(key, String(val));
  lit.setAttribute("fill", "#fff1cb");
  lit.setAttribute("d", moonPath(moon));
  svg.append(disc, lit);
  if (trend) {
    const arrow = document.createElementNS(ns, "path");
    arrow.dataset.moonTrend = trend;
    arrow.setAttribute("d", trend === "waxing" ? "M28 17V7m-3 3 3-3 3 3" : "M28 7v10m-3-3 3 3 3-3");
    arrow.setAttribute("fill", "none");
    arrow.setAttribute("stroke", "#e6dbc7");
    arrow.setAttribute("stroke-width", "1.65");
    arrow.setAttribute("stroke-linecap", "round");
    arrow.setAttribute("stroke-linejoin", "round");
    svg.append(arrow);
  }
  return svg;
}
function detail(day) {
  const result = get("sky-detail"),
    values = node("div", "", "sky-detail-values");
  const sun = node("div", "", "sky-sun-card"),
    line = node("div", "", "sky-sun-line");
  for (const [label, text] of [
    ["Sunrise", timeLabel(day.sunriseAt, day, "rise")],
    ["Sunset", timeLabel(day.sunsetAt, day, "set")],
  ]) {
    const item = node("div");
    item.append(node("small", label), node("strong", text));
    line.append(item);
  }
  sun.append(node("div", "", "sky-sun-arc"), line);
  const moon = node("div", "", "sky-moon-card"),
    description = node("div");
  description.append(
    node("small", "Moon phase"),
    node("strong", phaseTitle(day.moon)),
    node("span", Math.round(100 * day.moon.illuminationFraction) + "% illuminated at noon"),
  );
  moon.append(moonGraphic(day.moon), description);
  values.append(sun, moon);
  result.replaceChildren(values, node("small", "Local times. Terrain and weather can shift what you see.", "sky-caption"));
}
function selectSkyView(view) {
  for (const button of dialog().querySelectorAll("[data-sky-view]"))
    button.setAttribute("aria-pressed", String(button.dataset.skyView === view));
  get("sky-daylight-panel").hidden = view !== "daylight";
  get("sky-aurora-panel").hidden = view !== "aurora";
  if (view !== "aurora") cancelObservation(false);
}
function cancelObservation(focus = true) {
  const form = get("sky-aurora-editor");
  const wasOpen = !form.hidden;
  form.hidden = true;
  get("sky-aurora-panel").classList.remove("is-observing");
  get("sky-aurora-log").setAttribute("aria-expanded", "false");
  if (focus && wasOpen) get("sky-aurora-log").focus();
}
function setDate(date) {
  if (date < days.min || date > days.max || !date) return;
  selectedDate = date;
  current = undefined;
  observationRetry = undefined;
  observationChoice = undefined;
  get("sky-date").value = date;
  get("sky-previous").disabled = date <= days.min;
  get("sky-next").disabled = date >= days.max;
  get("sky-feedback").textContent = "";
  cancelObservation(false);
  get("sky-aurora-outlooks").hidden = true;
  get("sky-aurora-feedback").textContent = "";
  get("sky-aurora-log").hidden = date > localDay(new Date(), place().timezone);
  get("sky-archive-list").hidden = true;
  get("sky-save").disabled = true;
  const generation = ++sequence;
  ++skyHistoryVersion;
  const input = row(date);
  if (summary && key(input) === summaryKey) {
    current = summary;
    detail(summary);
    get("sky-save").disabled = false;
  } else {
    get("sky-detail").textContent = "Calculating sky times…";
    void call("astronomyDay", input)
      .then((day) => {
        if (generation !== sequence || !dialog().open) return;
        current = day;
        detail(day);
        get("sky-save").disabled = false;
      })
      .catch((error) => {
        if (generation === sequence) get("sky-detail").textContent = error.message;
      });
  }
  if (archiveAvailable()) void loadObservations();
}
function openSummary() {
  get("sky-place").textContent = selection().name;
  for (const id of ["sky-archive-actions", "sky-aurora-archive", "sky-aurora-local"]) get(id).hidden = !archiveAvailable();
  get("sky-aurora-save").hidden = true;
  get("sky-aurora-current").replaceChildren();
  selectSkyView("daylight");
  dialog().showModal();
  setDate(selection().date);
}
async function savedDays() {
  const list = get("sky-archive-list");
  if (!list.hidden) {
    list.hidden = true;
    ++skyHistoryVersion;
    return;
  }
  const version = ++skyHistoryVersion,
    date = selectedDate;
  const from = [shift(date, -182), days.min].sort().at(-1),
    until = [shift(date, 182), days.max].sort()[0];
  try {
    const data = await call("savedAstronomyDays", { ...place(), startDate: from, endDate: until });
    if (version !== skyHistoryVersion || !dialog().open) return;
    list.replaceChildren(
      ...data.entries.map((entry) => {
        const day = entry.day,
          li = node("li"),
          control = node("button", day.date + " · " + phaseTitle(day.moon), "secondary");
        control.type = "button";
        control.addEventListener("click", () => {
          setDate(day.date);
          ++sequence;
          current = day;
          detail(day);
          get("sky-save").disabled = false;
          get("sky-feedback").textContent = "Archived " + stamp(entry.savedAt, day.timezone) + ".";
        });
        li.append(control);
        return li;
      }),
    );
    list.hidden = false;
    if (!data.entries.length) get("sky-feedback").textContent = "No saved sky days in this range.";
    else get("sky-feedback").textContent = data.truncated ? "Showing the latest saved days for this range." : "";
  } catch (error) {
    if (version === skyHistoryVersion) get("sky-feedback").textContent = error.message;
  }
}
async function saveDay() {
  if (!current) return;
  const input = row(selectedDate),
    ctrl = get("sky-save");
  ctrl.disabled = true;
  get("sky-feedback").textContent = "Saving…";
  try {
    const entry = await call("saveAstronomyDay", input, true);
    if (selectedDate === input.date) get("sky-feedback").textContent = "Sky day saved · " + stamp(entry.savedAt, entry.day.timezone) + ".";
  } catch (error) {
    if (selectedDate === input.date) get("sky-feedback").textContent = error.message;
  } finally {
    if (selectedDate === input.date) ctrl.disabled = false;
  }
}
function showOutlook(parent, data, saved = false) {
  const zone = place().timezone;
  const value = data.overheadModelPct;
  parent.replaceChildren(
    node("p", Number.isFinite(value) ? "Overhead model signal: " + value + "%" : "No usable model value for this location."),
    node("p", `${saved ? "Archived NOAA SWPC outlook" : "Latest NOAA SWPC outlook"} · Valid ${stamp(data.validAt, zone)}`, "muted"),
    node(
      "small",
      `Retrieved ${stamp(data.retrievedAt, zone)}. Not the chance you’ll see aurora; daylight, clouds and your view matter.`,
      "muted",
    ),
  );
  if (!saved && Date.parse(data.validAt) < Date.now()) parent.append(node("p", "This outlook’s valid time has already passed.", "muted"));
}
async function outlook(save = false) {
  const request = ++auroraSequence;
  const target = get("sky-aurora-current");
  target.textContent = save ? "Saving NOAA outlook…" : "Loading NOAA outlook…";
  get("sky-aurora-save").hidden = true;
  const control = get(save ? "sky-aurora-save" : "sky-aurora-forecast");
  control.disabled = true;
  try {
    const data = await call(save ? "saveAuroraOutlook" : "auroraOutlook", place(), save);
    if (request !== auroraSequence || !dialog().open) return;
    showOutlook(target, data.forecast ?? data, save);
    get("sky-aurora-save").hidden = !archiveAvailable() || save;
  } catch (error) {
    if (request === auroraSequence) target.textContent = error.message;
  } finally {
    control.disabled = false;
  }
}
async function savedOutlooks() {
  const list = get("sky-aurora-outlooks");
  if (!list.hidden) {
    list.hidden = true;
    return;
  }
  const date = selectedDate,
    zone = place().timezone;
  try {
    const data = await call("savedAuroraOutlooks", row(date));
    if (date !== selectedDate || !dialog().open) return;
    const filtered = data.forecasts;
    list.replaceChildren(
      ...filtered.map((entry) => {
        const li = node("li"),
          control = node(
            "button",
            stamp(entry.forecast.validAt, zone) + " · Retrieved " + stamp(entry.forecast.retrievedAt, zone),
            "secondary",
          );
        control.type = "button";
        control.addEventListener("click", () => {
          showOutlook(get("sky-aurora-current"), entry.forecast, true);
          get("sky-aurora-save").hidden = true;
        });
        li.append(control);
        return li;
      }),
    );
    if (!filtered.length) list.append(node("li", "No saved outlooks for this date.", "muted"));
    else if (data.truncated) list.append(node("li", "Showing the 100 most recent captures for this date.", "muted"));
    list.hidden = false;
  } catch (error) {
    if (date === selectedDate) get("sky-aurora-feedback").textContent = error.message;
  }
}
async function loadObservations() {
  const date = selectedDate,
    generation = ++observationSequence;
  const list = get("sky-aurora-observations");
  list.replaceChildren();
  try {
    const { observations } = await call("auroraObservations", row(date));
    if (generation !== observationSequence || !dialog().open) return;
    list.replaceChildren(
      ...observations.map((o) => {
        const item = node("li"),
          extra = [o.direction, o.brightness].filter(Boolean).join(" · ");
        item.append(node("strong", sightings[o.sighting] + " · " + clock(o.observedAt, place().timezone)));
        if (extra || o.notes) item.append(node("p", [extra, o.notes].filter(Boolean).join(" · "), "muted"));
        return item;
      }),
    );
  } catch (error) {
    if (generation === observationSequence) get("sky-aurora-feedback").textContent = error.message;
  }
}
function sightingChoice(value) {
  observationChoice = value;
  get("sky-aurora-seen-details").hidden = value !== "seen";
  for (const item of dialog().querySelectorAll("[data-aurora-sighting]"))
    item.setAttribute("aria-pressed", String(item.dataset.auroraSighting === value));
}
function openObservation() {
  const panel = get("sky-aurora-editor");
  panel.hidden = false;
  get("sky-aurora-panel").classList.add("is-observing");
  get("sky-aurora-log").setAttribute("aria-expanded", "true");
  get("sky-aurora-editor-title").focus();
  if (!panel.hidden) {
    sightingChoice();
    observationRetry = undefined;
    get("sky-aurora-direction").value = "";
    get("sky-aurora-brightness").value = "";
    get("sky-aurora-notes").value = "";
    get("sky-aurora-time").value = selectedDate === localDay(new Date(), place().timezone) ? locTime(new Date(), place().timezone) : "";
  }
}
async function saveObservation() {
  const feedback = get("sky-aurora-feedback"),
    time = get("sky-aurora-time").value;
  if (!observationChoice || !time) {
    feedback.textContent = "Choose what you saw and enter the observation time.";
    return;
  }
  const { date, ...point } = row(selectedDate),
    ctrl = get("sky-aurora-observe");
  const input = { ...point, localTime: date + "T" + time, sighting: observationChoice, notes: get("sky-aurora-notes").value.trim() };
  if (observationChoice === "seen") {
    const direction = get("sky-aurora-direction").value,
      brightness = get("sky-aurora-brightness").value;
    if (direction) input.direction = direction;
    if (brightness) input.brightness = brightness;
  }
  const retryKey = key(input);
  if (observationRetry?.key !== retryKey) observationRetry = { key: retryKey, id: crypto.randomUUID() };
  ctrl.disabled = true;
  try {
    await call("saveAuroraObservation", { ...input, id: observationRetry.id }, true);
    if (date !== selectedDate) return;
    feedback.textContent = "Observation saved.";
    cancelObservation();
    await loadObservations();
  } catch (error) {
    if (date === selectedDate) feedback.textContent = error.message;
  } finally {
    ctrl.disabled = false;
  }
}
export function bindSky(select, local) {
  selection = select;
  archiveAvailable = local;
  get("sky-summary").addEventListener("click", openSummary);
  for (const button of dialog().querySelectorAll("[data-sky-view]"))
    button.addEventListener("click", () => selectSkyView(button.dataset.skyView));
  get("sky-aurora-log").setAttribute("aria-expanded", "false");
  get("sky-aurora-log").setAttribute("aria-controls", "sky-aurora-editor");
  get("sky-aurora-cancel").addEventListener("click", () => cancelObservation());
  dialog().addEventListener("cancel", (event) => {
    if (!get("sky-aurora-editor").hidden) {
      event.preventDefault();
      cancelObservation();
    }
  });
  get("sky-close").addEventListener("click", () => dialog().close());
  dialog().addEventListener("close", () => {
    ++sequence;
    ++auroraSequence;
    ++skyHistoryVersion;
    ++observationSequence;
  });
  get("sky-previous").addEventListener("click", () => setDate(shift(selectedDate, -1)));
  get("sky-next").addEventListener("click", () => setDate(shift(selectedDate, 1)));
  get("sky-date").addEventListener("change", (e) => {
    if (e.target.checkValidity()) setDate(e.target.value);
  });
  get("sky-save").addEventListener("click", () => void saveDay());
  get("sky-history").addEventListener("click", () => void savedDays());
  get("sky-aurora-forecast").addEventListener("click", () => void outlook());
  get("sky-aurora-save").addEventListener("click", () => void outlook(true));
  get("sky-aurora-archive").addEventListener("click", () => void savedOutlooks());
  get("sky-aurora-log").addEventListener("click", openObservation);
  for (const item of dialog().querySelectorAll("[data-aurora-sighting]"))
    item.addEventListener("click", () => sightingChoice(item.dataset.auroraSighting));
  get("sky-aurora-observe").addEventListener("click", () => void saveObservation());
}
