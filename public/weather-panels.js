/** Workspace tabs and the place, date and measure sheets. */
import { render } from "./weather-render.js";
import { stopPlayback } from "./weather-scene.js";
import { $, cell, dayISO, dayInput, shift, state } from "./weather-state.js";

export const destinations = [...document.querySelectorAll("[data-workspace]")];

const selection = $("view-settings");

const selectionTitles = { place: "Choose a place", date: "Choose a date", measure: "Measure and units", view: "Chart view" };

export function updateSelectionLabels() {
  const metric = $("metric").value,
    isUs = $("units").value === "us";
  const labels = { temperature_2m: isUs ? "°F" : "°C", precipitation: isUs ? "in" : "mm", wind_speed_10m: isUs ? "mph" : "km/h" };
  const measureName = metric === "wind_speed_10m" ? "Wind" : $("metric").selectedOptions[0]?.text;
  $("selection-measure").textContent = measureName + " · " + labels[metric];
  $("selection-view").textContent = ($("view").selectedOptions[0]?.text ?? "Hourly") + " ⌄";
  $("run-date-display").textContent = ($("run-date").value || "Run date") + " ⌄";
  const hints = {
    lead: "Forecast lead",
    hour: "Target hour",
    capture: "Capture time",
    "run-hour": "Run hour",
    "webcam-camera": "Camera",
    "webcam-time": "Frame time",
  };
  for (const trigger of document.querySelectorAll("[data-control]")) {
    const field = $(trigger.dataset.control);
    trigger.textContent = (field?.selectedOptions[0]?.text ?? hints[trigger.dataset.control]) + " ⌄";
  }
  for (const button of selection.querySelectorAll("[data-metric],[data-units]")) {
    const active = button.dataset.metric === metric || button.dataset.units === $("units").value;
    button.setAttribute("aria-pressed", String(active));
  }
}

export function bindPanels() {
  for (const button of document.querySelectorAll("[data-open-dialog]"))
    button.addEventListener("click", () => $(button.dataset.openDialog).showModal());

  for (const button of destinations)
    button.addEventListener("click", () => {
      state.openWorkspace = button.dataset.workspace;
      stopPlayback();
      for (const choice of destinations) {
        const selected = choice === button,
          panel = $(choice.dataset.workspace);
        choice.setAttribute("aria-pressed", String(selected));
        panel.hidden = !selected;
        if (panel instanceof HTMLDetailsElement) panel.open = selected;
      }
      $("workspace-context").hidden = state.openWorkspace === "forecast-panel";
      if (state.openWorkspace === "forecast-panel" && state.data) render(false);
    });

  document.addEventListener("click", (event) => {
    const trigger = event.target instanceof Element ? event.target.closest("[data-selection]") : null;
    if (!trigger) return;
    const key = trigger.dataset.selection;
    const hints = {
      lead: "Forecast lead",
      hour: "Target hour",
      capture: "Capture time",
      "run-hour": "Run hour",
      "webcam-camera": "Camera",
      "webcam-time": "Frame time",
    };
    $("selection-title").textContent =
      key === "control" ? hints[trigger.dataset.control] : key === "run-date" ? "Run date" : selectionTitles[key];
    for (const panel of selection.querySelectorAll("[data-selection-panel]")) panel.hidden = panel.dataset.selectionPanel !== key;
    if (key === "view" || key === "control") {
      const select = key === "view" ? $("view") : $(trigger.dataset.control);
      const container = key === "view" ? $("view-choices") : $("control-choices");
      container.replaceChildren(
        ...[...select.options]
          .filter((o) => !o.hidden)
          .map((option) => {
            const button = cell("button", option.text);
            button.type = "button";
            button.className = "secondary";
            button.disabled = option.disabled;
            button.setAttribute("aria-pressed", String(option.selected));
            button.addEventListener("click", () => {
              selection.close();
              select.value = option.value;
              select.dispatchEvent(new Event("change"));
            });
            return button;
          }),
      );
    }
    updateSelectionLabels();
    selection.showModal();
    if (key === "place") $("place").focus();
  });

  $("selection-close").addEventListener("click", () => selection.close());

  $("date-done").addEventListener("click", () => selection.close());

  $("run-date-done").addEventListener("click", () => selection.close());

  for (const button of selection.querySelectorAll("[data-day-offset]"))
    button.addEventListener("click", () => {
      dayInput.value = shift(dayISO(new Date(), state.place?.timezone), Number(button.dataset.dayOffset));
      dayInput.dispatchEvent(new Event("change"));
      selection.close();
    });

  for (const button of selection.querySelectorAll("[data-metric],[data-units]"))
    button.addEventListener("click", () => {
      const select = button.dataset.metric ? $("metric") : $("units");
      select.value = button.dataset.metric ?? button.dataset.units;
      select.dispatchEvent(new Event("change"));
      updateSelectionLabels();
    });
}
