/** Filters that refine a history answer. */
import { metrics } from "./ask-history-view.js";
import { fillQuery, showQuerySheet } from "./ask-query-help.js";
import { $, body, calendarDay, evidenceBody, evidenceSheet, format, node, shared, showStatus } from "./ask-state.js";
import { submit } from "./ask-submit.js";

const historySheet = $("ask-history-sheet");

const historyForm = $("ask-history-filters");

const sourceLabels = { any: "All sources", observed: "Measurements", estimate: "Estimates" };

function clockHour(value) {
  return String(value).padStart(2, "0") + ":00";
}

const comparisonSigns = { ">": ">", ">=": "≥", "<": "<", "<=": "≤", "=": "=", "!=": "≠" };

let retainValues = true;

function valuesLabel(values, unit) {
  return values.map((check) => comparisonSigns[check.operator] + " " + format(check.value, unit)).join(" and ");
}

function historyValues() {
  return Array.isArray(shared.historyState?.filters.values) ? shared.historyState.filters.values : [];
}

export function showHistoryFilters(filters, unit, formattedQuery) {
  const range =
    Number.isInteger(filters.startHour) || Number.isInteger(filters.endHour)
      ? clockHour(filters.startHour ?? 0) + "–" + clockHour(filters.endHour ?? 23)
      : "All day";
  const labels = [
    [filters.date ? calendarDay(filters.date) : "Choose date", "ask-history-date"],
    [metrics[filters.metric] ?? "Measurement", "history-metric"],
    [range, "ask-history-from"],
    [sourceLabels[filters.sourceKind] || "All sources", "history-source"],
    ...(Array.isArray(filters.values) && filters.values.length ? [[valuesLabel(filters.values, unit), "ask-history-values"]] : []),
  ];
  const row = node("div", undefined, "ask-history-chips");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Edit search filters");
  for (const [label, field] of labels) {
    const chip = node("button", label, "secondary");
    chip.type = "button";
    chip.setAttribute("aria-haspopup", "dialog");
    chip.setAttribute("aria-controls", historySheet.id);
    chip.addEventListener("click", () => openHistoryFilters(field));
    row.append(chip);
  }
  body.append(row);
  if (typeof formattedQuery === "string" && formattedQuery.trim()) {
    const resolved = node("div", undefined, "ask-resolved-query");
    resolved.append(node("code", formattedQuery));
    const controls = node("div", undefined, "ask-resolved-actions");
    const use = node("button", "Use exact query", "secondary");
    use.type = "button";
    use.addEventListener("click", () => fillQuery(formattedQuery));
    const copy = node("button", "Copy query", "secondary ask-copy-query");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(formattedQuery);
        copy.textContent = "Query copied";
        showStatus("Query copied.");
      } catch {
        showQuerySheet(formattedQuery);
      }
    });
    controls.append(use, copy);
    resolved.append(controls);
    body.append(resolved);
  }
}

function showValueRetention() {
  const values = historyValues();
  const controls = $("ask-history-value-controls");
  controls.hidden = !values.length;
  if (!values.length) return;
  const measurementChanged = new FormData(historyForm).get("history-metric") !== shared.historyState.filters.metric;
  const notice = $("ask-history-values");
  const clear = $("ask-clear-values");
  if (measurementChanged) {
    notice.textContent =
      "Changing the measurement removes the current value filters: " + valuesLabel(values, shared.historyState.unit) + ".";
    clear.hidden = true;
  } else {
    notice.textContent = retainValues
      ? "Value filters: " + valuesLabel(values, shared.historyState.unit) + "."
      : "Value filters will be cleared.";
    clear.hidden = false;
    clear.textContent = retainValues ? "Clear value filters" : "Keep value filters";
  }
}

function openHistoryFilters(field) {
  if (historySheet.open || !shared.historyState) return;
  const f = shared.historyState.filters;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: shared.location.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const yesterday = new Date(Date.parse(today + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
  $("ask-history-date").max = yesterday;
  $("ask-history-date").value = f.date || yesterday;
  for (const option of historyForm.elements.namedItem("history-metric")) option.checked = option.value === (f.metric ?? "temperature_2m");
  for (const option of historyForm.elements.namedItem("history-source")) option.checked = option.value === (f.sourceKind ?? "any");
  $("ask-history-from").value = Number.isInteger(f.startHour) ? clockHour(f.startHour) : "";
  $("ask-history-to").value = Number.isInteger(f.endHour) ? clockHour(f.endHour) : "";
  $("ask-history-to").setCustomValidity("");
  retainValues = true;
  showValueRetention();
  historySheet.showModal();
  const focus = $(field) ?? historyForm.querySelector(`input[name="${field}"]:checked`);
  focus?.focus();
}

export function showEvidenceLink(label, title, content) {
  const button = node("button", label, "secondary ask-evidence-button");
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", evidenceSheet.id);
  button.addEventListener("click", () => {
    $("ask-evidence-title").textContent = title;
    evidenceBody.replaceChildren(content);
    evidenceSheet.showModal();
  });
  body.append(button);
}

export function bindHistoryFilters() {
  historyForm.addEventListener("input", () => {
    $("ask-history-to").setCustomValidity("");
    showValueRetention();
  });

  $("ask-clear-values").addEventListener("click", () => {
    retainValues = !retainValues;
    showValueRetention();
  });

  historyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!shared.historyState) return;
    const fields = new FormData(historyForm);
    const filters = {
      date: $("ask-history-date").value,
      metric: fields.get("history-metric"),
      sourceKind: fields.get("history-source"),
    };
    const start = $("ask-history-from").value,
      end = $("ask-history-to").value;
    if (start) filters.startHour = Number(start.slice(0, 2));
    if (end) filters.endHour = Number(end.slice(0, 2));
    if ((filters.startHour ?? 0) > (filters.endHour ?? 23)) {
      $("ask-history-to").setCustomValidity("Choose an ending hour after the starting hour.");
      $("ask-history-to").reportValidity();
      return;
    }
    const values = historyValues();
    const metricChanged = filters.metric !== shared.historyState.filters.metric;
    if (values.length && !metricChanged && retainValues) filters.values = values;
    const question = shared.historyState.question;
    historySheet.close();
    void submit(question, filters, values.length > 0 && metricChanged);
  });
}
