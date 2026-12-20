import {
  addMetric,
  bindSportsEditor,
  clearPhoto,
  closePanel,
  openEditorPanel,
  panelName,
  renderEditor,
  startEditor,
} from "./sports-editor.js";
import { bindSportsFeeds } from "./sports-feeds.js";
import { loadReports } from "./sports-reports.js";
import { save, selectGpx, selectPhoto } from "./sports-save.js";
import { editor, get, setPressed, state } from "./sports-state.js";

bindSportsEditor();

get("sports-new").addEventListener("click", () => {
  get("sports-edit-main").inert = false;
  get("sports-save").textContent = "Save report";
  startEditor();
});

get("sports-cancel").addEventListener("click", () => {
  if (state.saving) return;
  if (panelName) {
    closePanel(false);
    return;
  }
  const partial = Boolean(state.committed);
  editor.close();
  if (partial) void loadReports();
});

editor.addEventListener("cancel", (e) => {
  if (state.saving) {
    e.preventDefault();
    return;
  }
  if (panelName) {
    e.preventDefault();
    closePanel(false);
  }
});

editor.addEventListener("close", () => {
  state.draftVersion++;
  clearPhoto();
  if (state.committed && get("sports-edit-main").inert) void loadReports();
});

for (const item of editor.querySelectorAll("[data-kind]"))
  item.addEventListener("click", () => {
    state.kind = item.dataset.kind;
    state.surface = "";
    state.trailStatus = "";
    state.crowds = {};
    renderEditor();
  });

for (const panel of ["conditions", "location", "crowds", "metrics"])
  get("sports-edit-" + panel).addEventListener("click", () => openEditorPanel(panel));

get("sports-gpx-input").addEventListener("change", (e) => void selectGpx(e.target));

get("sports-photo-input").addEventListener("change", (e) => void selectPhoto(e.target));

get("sports-panel-done").addEventListener("click", () => closePanel(true));

get("sports-custom-metric").addEventListener("click", () => addMetric());

get("sports-save").addEventListener("click", () => void save());

for (const item of document.querySelectorAll("[data-view]"))
  item.addEventListener("click", () => {
    state.reportView = item.dataset.view;
    setPressed("[data-view]", state.reportView, "view");
    void loadReports();
  });

const filter = get("sports-filter");

get("sports-period").addEventListener("click", () => filter.showModal());

get("sports-filter-close").addEventListener("click", () => filter.close());

for (const item of filter.querySelectorAll("[data-period]"))
  item.addEventListener("click", () => {
    state.period = Number(item.dataset.period);
    get("sports-period").textContent = item.textContent;
    filter.close();
    void loadReports();
  });
bindSportsFeeds();

void loadReports();
