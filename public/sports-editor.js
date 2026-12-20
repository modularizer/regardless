/** Trail report editor: conditions, crowds, measurements, place and time. */
import { mountSportsMap } from "./sports-map.js";
import { openReport } from "./sports-reports.js";
import {
  button,
  crowdLabels,
  crowdSummary,
  editor,
  el,
  get,
  metricOptions,
  msg,
  setPressed,
  sports,
  state,
  winter,
} from "./sports-state.js";

const map = mountSportsMap(get("sports-map"), {
  onSelect: (report) => void openReport(report.id),
  onPick: (point) => {
    state.selectedPin = point;
    get("sports-status").textContent = "Map point selected. New reports can use this location.";
  },
});

export function fitMap() {
  const input = state.reportList.map((item) =>
    item.id === state.focusedReport?.id ? state.focusedReport : { ...item, segments: item.mapSegments },
  );
  map.setReports(input);
  if (state.focusedReport) map.selectReport?.(state.focusedReport.id);
}

function clock(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    "T" +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes()) +
    ":" +
    pad(date.getSeconds())
  );
}

export function useInstant(iso, label) {
  const date = new Date(iso);
  if (!Number.isFinite(+date)) return;
  const input = get("sports-datetime");
  input.value = clock(date);
  state.timeBasis = { value: input.value, iso };
  get("sports-time-source").textContent = label;
}

export function timeValue() {
  const value = get("sports-datetime").value;
  if (state.timeBasis?.value === value) return state.timeBasis.iso;
  const date = new Date(value);
  if (!value || !Number.isFinite(+date) || !clock(date).startsWith(value)) throw new Error("Choose a valid local date and time.");
  return date.toISOString();
}

export function mapPoint(point) {
  get("sports-lat").value = String(point.latitude);
  get("sports-lon").value = String(point.longitude);
}

export function clearPhoto() {
  state.photo = undefined;
  state.photoToken++;
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
  state.photoUrl = undefined;
  get("sports-photo-input").value = "";
}

function pills(host, values, active, choose) {
  host.replaceChildren(
    ...values.map((value) => {
      const item = button(value, () => choose(value));
      item.setAttribute("aria-pressed", String(value === active));
      return item;
    }),
  );
}

function photoEvidence() {
  const main = get("sports-evidence-result");
  main.replaceChildren();
  if (state.track) {
    const km = state.track.distanceKm.toFixed(2) + " km";
    const row = el("div", "", "sports-evidence-row");
    row.append(
      el("small", km + " · " + state.track.segments.length + " GPX segment" + (state.track.segments.length === 1 ? "" : "s")),
      button("Remove GPX", () => {
        state.track = undefined;
        get("sports-gpx-input").value = "";
        photoEvidence();
      }),
    );
    main.append(row);
  }
  if (state.photo) {
    const row = el("div", "", "sports-evidence-row"),
      img = el("img", "");
    img.src = state.photoUrl;
    img.alt = "Selected trail photo";
    const data = state.photo.metadata;
    const tags = [
      Number.isFinite(data.latitude) ? "GPS found" : "No GPS",
      data.capturedAt ? "Capture time found" : data.localTime ? "Time zone missing" : "No capture time",
    ];
    row.append(
      img,
      el("small", tags.join(" · ")),
      button("Remove photo", () => {
        clearPhoto();
        photoEvidence();
      }),
    );
    main.append(row);
  }
}

function updateCrowdControls() {
  const opener = get("sports-edit-crowds");
  opener.hidden = state.kind === "grooming";
  opener.textContent = crowdSummary(state.crowds) || "Crowds & parking";
  for (const item of editor.querySelectorAll("[data-crowd-key]"))
    item.setAttribute("aria-pressed", String(state.crowds[item.dataset.crowdKey] === item.dataset.crowdValue));
}

export function renderEditor() {
  setPressed("[data-kind]", state.kind, "kind");
  get("sports-name").placeholder = state.kind === "grooming" ? "Trail or groomed section" : "Trail or activity name";
  get("sports-notes").placeholder = state.kind === "grooming" ? "What was groomed?" : "What was it like out there?";
  pills(
    get("sports-sports"),
    [...sports, ...(state.sport && !sports.includes(state.sport) ? [state.sport] : []), "Other"],
    state.sport,
    (v) => {
      if (v === "Other") {
        openEditorPanel("sport");
        return;
      }
      state.sport = v;
      renderEditor();
    },
  );
  get("sports-edit-conditions").textContent = [state.surface, state.trailStatus].filter(Boolean).join(" · ") || "Trail details";
  get("sports-edit-location").textContent = get("sports-lat").value && get("sports-lon").value ? "Time + map pin" : "Place & time";
  get("sports-edit-metrics").textContent = state.metrics.length
    ? state.metrics.length + " metric" + (state.metrics.length === 1 ? "" : "s")
    : "Add metrics";
  updateCrowdControls();
  const snowy = winter.has(state.sport) || state.kind === "grooming";
  pills(
    get("sports-surfaces"),
    snowy ? ["Packed snow", "Powder", "Ice", "Slush", "Mixed"] : ["Dirt", "Gravel", "Pavement", "Rock", "Mud", "Snow", "Ice", "Mixed"],
    state.surface,
    (v) => {
      state.surface = state.surface === v ? "" : v;
      renderEditor();
    },
  );
  pills(
    get("sports-conditions"),
    state.kind === "grooming"
      ? ["Groomed", "Track set", "Rolled", "Reworked"]
      : snowy
        ? ["Firm", "Soft", "Icy", "Thin cover", "Fresh tracks", "Closed"]
        : ["Dry", "Tacky", "Wet", "Muddy", "Loose", "Rutted", "Obstructed", "Closed"],
    state.trailStatus,
    (v) => {
      state.trailStatus = state.trailStatus === v ? "" : v;
      renderEditor();
    },
  );
  get("sports-status-label").textContent = state.kind === "grooming" ? "Grooming type" : "Trail condition";
  const presets = [
    ...metricOptions[snowy ? "snow" : "trail"],
    ...(state.kind === "condition"
      ? [
          ["Cars parked", "count"],
          ["Parking wait", "min"],
        ]
      : []),
  ];
  get("sports-metrics-presets").replaceChildren(...presets.map(([name, unit]) => button("+ " + name, () => addMetric(name, unit))));
  photoEvidence();
}

export function addMetric(name = "", unit = "") {
  if (state.metrics.length >= 32) return;
  if (name && state.metrics.some((m) => m.name === name && m.unit === unit)) {
    const inputs = get("sports-metrics-edit").querySelectorAll('input[type="number"]');
    inputs[state.metrics.findIndex((m) => m.name === name && m.unit === unit)]?.focus();
    return;
  }
  state.metrics.push({ name, unit, value: "" });
  renderMetricInputs();
  const row = get("sports-metrics-edit").lastElementChild;
  row?.querySelector(name ? 'input[type="number"]' : "input")?.focus();
}

function renderMetricInputs() {
  const target = get("sports-metrics-edit");
  target.replaceChildren(
    ...state.metrics.map((m, index) => {
      const row = el("div", "", "sports-metric-edit");
      for (const [key, label] of [
        ["name", "Metric"],
        ["value", "Value"],
        ["unit", "Unit"],
      ]) {
        const wrap = el("div"),
          input = el("input"),
          text = el("label", label);
        input.type = key === "value" ? "number" : "text";
        input.id = "sports-metric-" + index + "-" + key;
        text.htmlFor = input.id;
        if (key === "value") {
          input.step = "any";
          input.inputMode = "decimal";
        } else input.maxLength = key === "name" ? 80 : 30;
        input.value = m[key];
        input.addEventListener("input", () => {
          m[key] = input.value;
        });
        wrap.append(text, input);
        row.append(wrap);
      }
      row.append(
        button("Remove", () => {
          state.metrics.splice(index, 1);
          renderMetricInputs();
          get("sports-custom-metric").focus();
        }),
      );
      return row;
    }),
  );
}

export let panelName, panelTrigger;

export function openEditorPanel(name, trigger = document.activeElement) {
  panelName = name;
  panelTrigger = trigger;
  get("sports-editor-title").textContent = {
    conditions: "Trail details",
    location: "Place & time",
    crowds: "Crowds & parking",
    metrics: "Metrics",
    sport: "Choose a sport",
  }[name];
  get("sports-edit-main").hidden = true;
  get("sports-edit-panel").hidden = false;
  get("sports-editor-footer").hidden = true;
  for (const section of editor.querySelectorAll("[data-panel]")) section.hidden = section.dataset.panel !== name;
  if (name === "sport") get("sports-custom-sport").focus();
  else get("sports-panel-done").focus();
}

export function closePanel(useChanges) {
  if (useChanges && panelName === "sport") {
    const other = get("sports-custom-sport").value.trim();
    if (other) state.sport = other;
  }
  panelName = undefined;
  get("sports-editor-title").textContent = "New report";
  get("sports-edit-main").hidden = false;
  get("sports-edit-panel").hidden = true;
  get("sports-editor-footer").hidden = false;
  const trigger = panelTrigger;
  renderEditor();
  trigger?.focus();
}

export function startEditor() {
  if (state.saving) return;
  state.draftVersion++;
  state.kind = state.reportView;
  state.sport = "";
  state.surface = "";
  state.trailStatus = "";
  state.crowds = {};
  state.metrics = [];
  state.track = undefined;
  state.retry = undefined;
  state.committed = undefined;
  clearPhoto();
  renderMetricInputs();
  for (const id of ["sports-name", "sports-notes", "sports-gpx-input", "sports-lat", "sports-lon", "sports-custom-sport"])
    get(id).value = "";
  useInstant(new Date().toISOString(), "Defaulted to now; change it if needed.");
  if (state.selectedPin) mapPoint(state.selectedPin);
  msg.textContent = "";
  closePanel(false);
  editor.showModal();
}

export function bindSportsEditor() {
  for (const key of ["trail", "parking"]) {
    const target = get("sports-" + key + "-crowds");
    for (const [index, [value, label]] of Object.entries(crowdLabels[key]).entries()) {
      const control = button(label, () => {
        if (state.crowds[key] === value) delete state.crowds[key];
        else state.crowds[key] = value;
        updateCrowdControls();
      });
      const gauge = el("span", "", "sports-rating-gauge");
      gauge.setAttribute("aria-hidden", "true");
      for (let mark = 0; mark < 4; mark++) gauge.append(el("i", "", mark <= index ? "active" : ""));
      const check = el("span", "✓", "sports-rating-check");
      check.setAttribute("aria-hidden", "true");
      control.replaceChildren(gauge, el("span", label), check);
      control.dataset.crowdKey = key;
      control.dataset.crowdValue = value;
      control.setAttribute("aria-pressed", "false");
      target.append(control);
    }
  }
}
