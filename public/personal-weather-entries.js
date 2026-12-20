/** Load and list the selected day's log entries. */
import { profileFetch } from "./household.js";
import { outfitInput } from "./personal-outfit.js";
import { iceNumbers, marineChoices, marineNumbers, waterSummary } from "./personal-water.js";
import {
  actions,
  comfortLabels,
  day,
  dayControls,
  fields,
  layerFields,
  list,
  localDisplay,
  node,
  number,
  numericText,
  outfitFields,
  pane,
  query,
  shared,
  status,
} from "./personal-weather-state.js";

export const hairFields = [
  ["hairLength", "Hair"],
  ["facialHair", "Facial hair"],
];

export function hairSummary(record) {
  return hairFields.flatMap(([key, label]) => (record[key] ? [label + ": " + record[key]] : [])).join(" · ");
}

export function currentHair() {
  return Object.fromEntries(
    hairFields.flatMap(([key]) => {
      const value = outfitInput(key).value.trim();
      return value ? [[key, value]] : [];
    }),
  );
}

export function render() {
  const { timezone, units } = shared.select();
  const nodes = shared.entries.map((entry) => {
    const row = node("li", "");
    const isForecast = entry.kind === "forecast";
    row.append(node("strong", `${isForecast ? "My forecast" : "Observation"} · ${localDisplay(entry.validAt, timezone)}`));
    if (entry.notes) row.append(node("p", entry.notes));
    if (!isForecast) {
      const comfort = comfortLabels.get(entry.comfort);
      const context = [entry.clothing ? "Wore " + entry.clothing : "", comfort ? "Felt " + comfort.toLowerCase() : ""]
        .filter(Boolean)
        .join(" · ");
      if (context) row.append(node("p", context, "muted"));
      const hair = hairSummary(entry);
      if (hair) row.append(node("p", hair, "muted"));
      if (entry.activity) row.append(node("p", "Activity: " + entry.activity, "muted"));
      const layers = layerFields.flatMap(([key, label]) => (entry[key] ? [label + ": " + entry[key]] : []));
      if (layers.length) row.append(node("p", layers.join(" · "), "muted"));
      if (Array.isArray(entry.wardrobe))
        for (const [state, label] of outfitFields) {
          const names = entry.wardrobe.filter((item) => item.state === state && typeof item.label === "string").map((item) => item.label);
          if (names.length) row.append(node("p", label + ": " + names.join(", "), "muted"));
        }
    }
    if (entry.marine) {
      const sea = [
        ...waterSummary(entry.marine, marineNumbers, units),
        ...marineChoices.flatMap(([key, label]) => (entry.marine[key] ? [label + ": " + entry.marine[key]] : [])),
      ];
      if (sea.length) row.append(node("p", sea.join(" · "), "muted"));
    }
    if (entry.lakeIce) {
      const ice = waterSummary(entry.lakeIce, iceNumbers, units);
      if (ice.length) row.append(node("p", ice.join(" · "), "muted"));
      for (const spot of entry.lakeIce.spots ?? []) {
        const coordinates = spot.latitude !== undefined ? spot.latitude + ", " + spot.longitude : "";
        row.append(
          node("p", [spot.label, coordinates, numericText(spot.thicknessCm, iceNumbers[1], units)].filter(Boolean).join(" · "), "muted"),
        );
      }
    }
    for (const item of entry.customMetrics ?? []) {
      row.append(node("p", item.label + ": " + String(item.value) + (item.unit ? " " + item.unit : ""), "muted"));
    }
    const measurements = fields.flatMap(([key, label, metric, us, , fromMetric]) => {
      const value = entry.measurements?.[key];
      if (!Number.isFinite(value)) return [];
      return [`${label} ${number.format(units === "us" ? fromMetric(value) : value)} ${units === "us" ? us : metric}`];
    });
    if (measurements.length) row.append(node("p", measurements.join(" · "), "muted"));
    row.append(node("small", "Logged " + localDisplay(entry.recordedAt, timezone), "muted"));
    return row;
  });
  list().replaceChildren(...nodes);
  const saved = shared.pending === shared.loadedKey;
  if (saved) shared.pending = undefined;
  const message = saved ? "Saved to your local weather log." : shared.entries.length ? "" : "No personal entries for this place and day.";
  status().textContent = [message, shared.truncated ? "Showing the newest entries for this day; older entries are not shown." : ""]
    .filter(Boolean)
    .join(" ");
}

export function setPersonalWeatherHour(value) {
  shared.selectedHour = Number.isFinite(value) ? value : undefined;
}

export async function refreshPersonalWeather(force = false) {
  if (!pane().open) return;
  const location = shared.select();
  if (!location.date) return;
  const mainKey = query(location);
  if (shared.mainSelectionKey !== mainKey) {
    shared.mainSelectionKey = mainKey;
    day().value = location.date;
  }
  if (!day().validity.valid) return;
  const key = query({ ...location, date: day().value });
  if (!force && key === shared.loadedKey && shared.entries) {
    render();
    return;
  }
  if (!force && key === shared.request?.key) return;
  shared.request?.controller.abort();
  const active = { key, controller: new AbortController() };
  shared.request = active;
  shared.loadedKey = undefined;
  shared.entries = undefined;
  actions().hidden = true;
  list().replaceChildren();
  status().textContent = "Loading your weather log…";
  try {
    const response = await profileFetch("./getPersonalWeather?" + key, {
      signal: active.controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (shared.request !== active) return;
    if ([403, 404, 503].includes(response.status)) {
      dayControls().hidden = true;
      status().textContent = "My weather log needs the local archive to be enabled.";
      return;
    }
    if (!response.ok) throw new Error("Could not load");
    const body = await response.json();
    if (shared.request !== active) return;
    if (!Array.isArray(body.entries)) throw new Error("Invalid result");
    shared.entries = body.entries;
    shared.truncated = body.truncated === true;
    shared.loadedKey = key;
    dayControls().hidden = false;
    actions().hidden = false;
    render();
  } catch {
    if (shared.request === active) status().textContent = "Couldn’t load your weather log. Close and reopen it to retry.";
  } finally {
    if (shared.request === active) shared.request = undefined;
  }
}
