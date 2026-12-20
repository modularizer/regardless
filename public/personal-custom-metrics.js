/** Custom measurements for a log entry. */
import { profileFetch } from "./household.js";
import { labelledInput } from "./personal-water.js";
import { get, node, shared } from "./personal-weather-state.js";

const customValues = new Map();

let customCatalog,
  customEditId,
  customLoad,
  customGeneration = 0,
  customBusy = false;

const customHost = () => get("personal-custom-picks");

const customStatus = () => get("personal-custom-status");

export function customReadings() {
  return [...customValues.entries()].filter(([, value]) => value !== "").map(([id, value]) => ({ id, value: Number(value) }));
}

export function updateCustomSummary() {
  const count = customReadings().length;
  get("personal-custom-summary").textContent = "Custom metrics" + (count ? " · " + count : "");
}

function renderCustomMetrics(active) {
  const picks = customHost(),
    slots = get("personal-custom-values");
  picks.replaceChildren();
  slots.replaceChildren();
  for (const metric of customCatalog ?? []) {
    const label = metric.label + (metric.unit ? " (" + metric.unit + ")" : "");
    const pick = node("button", metric.label + (customValues.get(metric.id) ? " · " + customValues.get(metric.id) : ""), "secondary");
    pick.type = "button";
    pick.setAttribute("aria-pressed", String(metric.id === active));
    pick.addEventListener("click", () => renderCustomMetrics(metric.id));
    picks.append(pick);
    if (metric.id !== active) continue;
    const slot = node("div", "");
    const input = labelledInput(label, "personal-custom-value", slot, "number");
    input.value = customValues.get(metric.id) ?? "";
    input.addEventListener("input", () => {
      customValues.set(metric.id, input.value);
      pick.textContent = metric.label + (input.value !== "" ? " · " + input.value : "");
    });
    slots.append(slot);
    input.focus();
  }
}

export async function openCustomMetrics() {
  if (customCatalog) {
    renderCustomMetrics();
    return;
  }
  if (customLoad) return;
  const generation = customGeneration;
  const controller = new AbortController();
  customLoad = controller;
  customStatus().textContent = "Loading your metrics…";
  try {
    const response = await profileFetch("./customMetrics", { signal: controller.signal });
    if (!response.ok) throw new Error("Couldn’t load custom metrics.");
    const { metrics } = await response.json();
    if (generation !== customGeneration || controller.signal.aborted) return;
    customCatalog = metrics;
    customStatus().textContent = metrics.length ? "" : "Create a metric once, then use it in any observation or forecast.";
    if (shared.editing === "custom") renderCustomMetrics();
  } catch {
    if (!controller.signal.aborted && generation === customGeneration)
      customStatus().textContent = "Couldn’t load custom metrics. Reopen this panel to try again.";
  } finally {
    if (customLoad === controller) customLoad = undefined;
  }
}

export function resetCustomMetrics() {
  customGeneration++;
  customLoad?.abort();
  customLoad = undefined;
  customValues.clear();
  customCatalog = undefined;
  customEditId = undefined;
  get("personal-custom-name").value = "";
  get("personal-custom-unit").value = "";
  get("personal-custom-definition").hidden = true;
  customHost().replaceChildren();
  get("personal-custom-values").replaceChildren();
  customStatus().textContent = "";
}

export async function addCustomMetric() {
  if (customBusy) return;
  const label = get("personal-custom-name").value.trim(),
    unit = get("personal-custom-unit").value.trim();
  if (!label) {
    customStatus().textContent = "Give your metric a name.";
    get("personal-custom-name").focus();
    return;
  }
  const key = JSON.stringify([label, unit]);
  if (customEditId?.key !== key) customEditId = { key, id: crypto.randomUUID() };
  const generation = customGeneration,
    button = get("personal-custom-add");
  customBusy = true;
  button.disabled = true;
  try {
    const response = await profileFetch("./saveCustomMetric", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" },
      body: JSON.stringify({ id: customEditId.id, label, unit }),
    });
    const result = await response.json();
    if (generation !== customGeneration) return;
    if (!response.ok) {
      customStatus().textContent = result.error ?? "Couldn’t create the metric.";
      return;
    }
    customLoad?.abort();
    customLoad = undefined;
    customCatalog = [...(customCatalog ?? []).filter((metric) => metric.id !== result.id), result].sort((a, b) =>
      a.label.localeCompare(b.label),
    );
    get("personal-custom-definition").hidden = true;
    get("personal-custom-name").value = "";
    get("personal-custom-unit").value = "";
    customEditId = undefined;
    customStatus().textContent = "Metric added. Enter a value for this entry.";
    if (shared.editing === "custom") renderCustomMetrics(result.id);
  } catch {
    if (generation === customGeneration) customStatus().textContent = "Couldn’t confirm the metric was created. Try again.";
  } finally {
    customBusy = false;
    button.disabled = false;
  }
}
