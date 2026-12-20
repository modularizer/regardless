import { addCustomMetric } from "./personal-custom-metrics.js";
import { bindDictation, stopDictation } from "./personal-dictation.js";
import { makeOutfitControls, outfitInput, stopOutfit } from "./personal-outfit.js";
import { bindWardrobe } from "./personal-wardrobe.js";
import { addIceSpot } from "./personal-water.js";
import { openEditor, save, showLogEditor, showLogOverview, updateHair, updateQuickLog } from "./personal-weather-editor.js";
import { refreshPersonalWeather, render } from "./personal-weather-entries.js";
import { day, dialog, get, pane, shared } from "./personal-weather-state.js";

export function bindPersonalWeather(selection) {
  shared.select = selection;
  makeOutfitControls();
  get("personal-add-ice-spot").addEventListener("click", addIceSpot);
  get("personal-custom-new").addEventListener("click", () => {
    get("personal-custom-definition").hidden = false;
    get("personal-custom-name").focus();
  });
  get("personal-custom-add").addEventListener("click", () => void addCustomMetric());
  for (const button of dialog().querySelectorAll("[data-hair-field]"))
    button.addEventListener("click", () => {
      const input = outfitInput(button.dataset.hairField);
      input.value = input.value === button.textContent ? "" : button.textContent;
      updateHair();
    });
  pane().addEventListener("toggle", () => {
    if (pane().open) void refreshPersonalWeather(true);
    else {
      shared.request?.controller.abort();
      shared.request = undefined;
    }
  });
  day().addEventListener("change", () => {
    if (day().validity.valid) void refreshPersonalWeather();
  });
  get("units").addEventListener("change", () => {
    if (pane().open && shared.entries) render();
  });
  get("personal-observation").addEventListener("click", () => openEditor("observation"));
  get("personal-forecast").addEventListener("click", () => openEditor("forecast"));
  get("personal-weather-cancel").addEventListener("click", () => dialog().close());
  dialog().addEventListener("close", () => {
    stopOutfit();
    stopDictation();
  });
  bindDictation();
  bindWardrobe();
  dialog().addEventListener("cancel", (event) => {
    if (shared.saving) event.preventDefault();
    else if (shared.editing) {
      event.preventDefault();
      showLogOverview();
    }
  });
  for (const button of dialog().querySelectorAll("[data-log-edit]"))
    button.addEventListener("click", () => showLogEditor(button.dataset.logEdit, button));
  for (const id of ["personal-log-done", "personal-log-back"])
    get(id).addEventListener("click", () => {
      const panel = dialog().querySelector(`[data-log-panel="${shared.editing}"]`);
      const invalid = panel?.querySelector("input:invalid");
      if (invalid) {
        invalid.reportValidity();
        return;
      }
      showLogOverview();
    });
  get("personal-weather-form").addEventListener("submit", (event) => void save(event));
  get("personal-weather-form").addEventListener("input", updateQuickLog);
  get("personal-weather-form").addEventListener(
    "invalid",
    (event) => {
      const panel = event.target.closest("[data-log-panel]");
      if (panel && !shared.editing) showLogEditor(panel.dataset.logPanel);
    },
    true,
  );
  for (const button of dialog().querySelectorAll("[data-comfort]"))
    button.addEventListener("click", () => {
      const input = get("personal-weather-comfort");
      input.value = input.value === button.dataset.comfort ? "" : button.dataset.comfort;
      updateQuickLog();
    });
  for (const button of dialog().querySelectorAll("[data-activity]"))
    button.addEventListener("click", () => {
      const input = get("personal-weather-activity");
      input.value = input.value.trim() === button.dataset.activity ? "" : button.dataset.activity;
      updateQuickLog();
    });
}
