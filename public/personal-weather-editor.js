/** Open, summarize and save a log entry. */
import { profileFetch } from "./household.js";
import { customReadings, openCustomMetrics, resetCustomMetrics, updateCustomSummary } from "./personal-custom-metrics.js";
import { resetDictation, stopDictation } from "./personal-dictation.js";
import { outfitInput, startOutfit } from "./personal-outfit.js";
import { outfitWardrobe } from "./personal-wardrobe.js";
import { readWater, resetWaterEditors, updateWater } from "./personal-water.js";
import { currentHair, hairFields, hairSummary, refreshPersonalWeather } from "./personal-weather-entries.js";
import { day, dialog, feedback, fields, get, layerFields, localFieldValue, node, query, shared, status } from "./personal-weather-state.js";

const editTitles = {
  custom: "Custom metrics",
  marine: "Ocean conditions",
  ice: "Lake ice",
  hair: "Hair details",
  wardrobe: "My wardrobe",
  dictate: "Dictate an observation",
  time: "When was it?",
  activity: "Activity",
  notes: "Note",
  layers: "Custom clothing",
  measurements: "Measurements",
};

export function showLogEditor(panel, trigger) {
  if (!Object.hasOwn(editTitles, panel)) return;
  shared.editing = panel;
  shared.editTrigger = trigger ?? dialog().querySelector(`[data-log-edit="${panel}"]`);
  get("personal-log-overview").hidden = true;
  get("personal-log-footer").hidden = true;
  get("personal-log-editor").hidden = false;
  for (const section of dialog().querySelectorAll("[data-log-panel]")) section.hidden = section.dataset.logPanel !== panel;
  const heading = get("personal-log-editor-title");
  heading.textContent = panel === "time" && shared.kind === "forecast" ? "When is it for?" : editTitles[panel];
  dialog().scrollTop = 0;
  if (panel === "notes") get("personal-weather-notes").focus();
  else heading.focus();
  if (panel === "custom") void openCustomMetrics();
}

export function showLogOverview(restoreFocus = true) {
  if (shared.editing === "dictate") stopDictation();
  if (shared.editing === "wardrobe") {
    shared.wardrobeRequest?.abort();
    shared.wardrobeRequest = undefined;
  }
  const trigger = shared.editTrigger;
  shared.editing = shared.editTrigger = undefined;
  get("personal-log-editor").hidden = true;
  get("personal-log-overview").hidden = false;
  get("personal-log-footer").hidden = false;
  for (const section of dialog().querySelectorAll("[data-log-panel]")) section.hidden = true;
  if (restoreFocus) trigger?.focus();
}

export function updateHair() {
  const hair = currentHair();
  for (const button of dialog().querySelectorAll("[data-hair-field]")) {
    button.setAttribute("aria-pressed", String(hair[button.dataset.hairField] === button.textContent));
  }
  get("personal-hair-summary").textContent = hairSummary(hair) || "Add hair details";
}

export function updateQuickLog() {
  updateHair();
  updateWater();
  updateCustomSummary();
  const comfort = get("personal-weather-comfort").value;
  const activity = get("personal-weather-activity").value.trim();
  for (const button of dialog().querySelectorAll("[data-comfort]"))
    button.setAttribute("aria-pressed", String(button.dataset.comfort === comfort));
  for (const button of dialog().querySelectorAll("[data-activity]"))
    button.setAttribute("aria-pressed", String(button.dataset.activity === activity));
  get("personal-activity-summary").textContent = activity || "Add activity";
  const note = get("personal-weather-notes").value.trim().replace(/\s+/g, " ");
  get("personal-notes-summary").textContent = note
    ? note.slice(0, 31) + (note.length > 31 ? "…" : "")
    : shared.kind === "forecast"
      ? "What do you expect?"
      : "Add a note";
  const completed = [...get("personal-weather-measurements").querySelectorAll("input")].filter((input) => input.value !== "").length;
  get("personal-measurements-summary").textContent = completed
    ? `${completed} measurement${completed === 1 ? "" : "s"}`
    : "Add measurements";
  const value = get("personal-weather-time").value;
  const title = shared.kind === "forecast" ? "For " : "";
  const [date, time] = value.split("T");
  // The input is already wall time at the chosen place; this label must not reinterpret it in the device zone.
  if (date && time) {
    const display = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    });
    get("personal-time-summary").textContent = title + display.format(new Date(value + "Z"));
  } else get("personal-time-summary").textContent = "Set time";
}

export function openEditor(nextKind) {
  shared.context = { ...shared.select(), date: day().value };
  shared.kind = nextKind;
  shared.retry = undefined;
  const forecast = shared.kind === "forecast";
  resetWaterEditors(forecast);
  resetCustomMetrics();
  get("personal-weather-title").textContent = forecast ? "Add my forecast" : "Log observation";
  get("personal-weather-location").textContent = shared.context.name + " · " + shared.context.timezone.replaceAll("_", " ");
  get("personal-weather-time-label").textContent = forecast ? "Forecast for (local time)" : "Observed at (local time)";
  const chartTime = shared.selectedHour === undefined ? "" : localFieldValue(new Date(shared.selectedHour), shared.context.timezone);
  const now = localFieldValue(new Date(), shared.context.timezone);
  const when = get("personal-weather-time");
  when.min = forecast ? now : "";
  when.max = forecast ? "" : now;
  const selected = chartTime.startsWith(shared.context.date)
    ? chartTime
    : now.startsWith(shared.context.date)
      ? now
      : shared.context.date + "T12:00";
  when.value = forecast ? (selected >= now ? selected : now) : selected <= now ? selected : now;
  get("personal-weather-notes").value = "";
  get("personal-weather-clothing").value = "";
  for (const [key] of hairFields) outfitInput(key).value = "";
  get("personal-weather-activity").value = "";
  get("personal-activity-summary").hidden = forecast;
  get("personal-dictate-action").hidden = forecast;
  resetDictation();
  shared.wardrobeTarget = undefined;
  outfitWardrobe.clear();
  get("personal-weather-comfort").value = "";
  get("personal-outfit").hidden = forecast;
  get("personal-weather-comfort-fields").hidden = forecast;
  get("personal-layers-summary").hidden = forecast;
  for (const [key] of layerFields) get("personal-weather-" + key).value = "";
  get("personal-weather-notes").placeholder = forecast
    ? "What weather are you expecting?"
    : "What did you observe? For rain or snow totals, note the time period.";
  const grid = get("personal-weather-measurements");
  showLogOverview(false);
  const picks = get("personal-measurement-picks");
  picks.replaceChildren();

  grid.replaceChildren(
    ...fields
      .filter(([key]) => forecast || key !== "precipitationProbabilityPct")
      .map(([key, label, metric, us]) => {
        const input = document.createElement("input");
        input.id = "personal-weather-" + key;
        input.type = "number";
        input.step = "any";
        input.inputMode = key === "temperatureC" || key === "apparentTemperatureC" ? "text" : "decimal";
        if (key !== "temperatureC" && key !== "apparentTemperatureC") input.min = "0";
        if (key === "humidityPct" || key === "precipitationProbabilityPct") input.max = "100";
        const name = node("label", `${label} (${shared.context.units === "us" ? us : metric})`);
        name.htmlFor = input.id;
        const group = node("div", "");
        group.hidden = true;
        group.append(name, input);
        const pick = node("button", label, "secondary");
        pick.type = "button";
        pick.setAttribute("aria-pressed", "false");
        pick.setAttribute("aria-controls", input.id);
        pick.addEventListener("click", () => {
          if (!group.hidden) {
            input.focus();
            return;
          }
          group.hidden = false;
          pick.setAttribute("aria-pressed", "true");
          input.focus();
        });
        picks.append(pick);
        return group;
      }),
  );
  feedback().textContent = "";
  updateQuickLog();
  dialog().showModal();
  if (!forecast) void startOutfit();
}

export async function save(event) {
  event.preventDefault();
  if (shared.saving || shared.editing || !shared.context) return;
  const { latitude, longitude, timezone, units } = shared.context;
  const measurements = Object.fromEntries(
    fields.flatMap(([key, , , , toMetric]) => {
      const input = get("personal-weather-" + key);
      if (!input?.value) return [];
      return [[key, units === "us" ? toMetric(input.valueAsNumber) : input.valueAsNumber]];
    }),
  );
  const notes = get("personal-weather-notes").value.trim();
  const activity = shared.kind === "observation" ? get("personal-weather-activity").value.trim() : "";
  const clothing = shared.kind === "observation" ? get("personal-weather-clothing").value.trim() : "";
  const comfort = shared.kind === "observation" ? get("personal-weather-comfort").value : "";
  const layers =
    shared.kind === "observation"
      ? Object.fromEntries(
          layerFields.flatMap(([key]) => {
            const value = get("personal-weather-" + key).value.trim();
            return value ? [[key, value]] : [];
          }),
        )
      : {};
  const hair = shared.kind === "observation" ? currentHair() : {};
  const customMetrics = customReadings();
  const marine = readWater("marine"),
    lakeIce = shared.kind === "observation" ? readWater("ice") : {};
  const wardrobe = shared.kind === "observation" ? [...outfitWardrobe.values()].map(({ id, state }) => ({ id, state })) : [];
  if (
    !notes &&
    !Object.keys(measurements).length &&
    !clothing &&
    !comfort &&
    !activity &&
    !Object.keys(layers).length &&
    !wardrobe.length &&
    !Object.keys(hair).length &&
    !Object.keys(marine).length &&
    !Object.keys(lakeIce).length &&
    !customMetrics.length
  ) {
    feedback().textContent =
      shared.kind === "observation"
        ? "Add a note, measurement, activity, outfit, or water detail."
        : "Add a note or at least one measurement.";
    return;
  }
  const localTime = get("personal-weather-time").value;
  const entry = {
    kind: shared.kind,
    latitude,
    longitude,
    timezone,
    localTime,
    notes,
    measurements,
    ...(customMetrics.length ? { customMetrics } : {}),
    ...(Object.keys(marine).length ? { marine } : {}),
    ...(Object.keys(lakeIce).length ? { lakeIce } : {}),
    ...(clothing ? { clothing } : {}),
    ...(comfort ? { comfort } : {}),
    ...(activity ? { activity } : {}),
    ...layers,
    ...hair,
    ...(wardrobe.length ? { wardrobe } : {}),
  };
  const key = JSON.stringify(entry);
  if (shared.retry?.key !== key) shared.retry = { key, id: crypto.randomUUID() };
  shared.saving = true;
  get("personal-weather-save").disabled = true;
  get("personal-weather-cancel").disabled = true;
  feedback().textContent = "Saving…";
  try {
    const response = await profileFetch("./savePersonalWeather", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Regardless-Local": "1",
      },
      body: JSON.stringify({ id: shared.retry.id, ...entry }),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const unavailable = [403, 404, 503].includes(response.status);
      feedback().textContent = unavailable
        ? "The local archive is not available. Your entry wasn’t saved."
        : typeof detail?.error === "string" && detail.error.length < 240
          ? detail.error
          : "Couldn’t save the entry. Please try again.";
      return;
    }
    dialog().close();
    const date = localTime.slice(0, 10);
    shared.pending = query({ ...shared.context, date });
    if (query({ ...shared.select(), date }) === shared.pending) {
      day().value = date;
      await refreshPersonalWeather(true);
    } else {
      status().textContent = `Saved for ${shared.context.name} on ${date}.`;
    }
  } catch {
    feedback().textContent = "Couldn’t confirm the save. Please try again.";
  } finally {
    shared.saving = false;
    get("personal-weather-save").disabled = false;
    get("personal-weather-cancel").disabled = false;
  }
}
