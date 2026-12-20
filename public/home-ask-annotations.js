// Keep AI decoration declarative: the model never supplies selectors, CSS or markup.
const targets = new Set(["grid", "date", "cell", "result", "readings"]);
const effects = new Set(["circle", "highlight", "pulse", "snow", "rain", "wind"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function normalizeAskAnnotations(value) {
  if (!Array.isArray(value)) return [];
  const annotations = new Map();
  for (const item of value.slice(0, 24)) {
    if (!item || !targets.has(item.target) || !effects.has(item.effect)) continue;
    const { target, effect, date, lead } = item;
    if ((target === "date" || target === "cell") && !validDate(date)) continue;
    if (target === "cell" && (!Number.isInteger(lead) || lead < -1 || lead > 10)) continue;
    const normalized = { target, effect };
    if (target === "date" || target === "cell") normalized.date = date;
    if (target === "cell") normalized.lead = lead;
    annotations.set(JSON.stringify(normalized), normalized);
    if (annotations.size >= 6) break;
  }
  return [...annotations.values()];
}

function visible(element) {
  return element && !element.closest("[hidden]") &&
    (!element.getClientRects || element.getClientRects().length > 0);
}

export function findAskAnnotationTarget(root, annotation) {
  const find = (selector, predicate = () => true) =>
    Array.from(root.querySelectorAll(selector)).find((el) => visible(el) && predicate(el));
  switch (annotation.target) {
    case "grid":
      return find("#home-week") ?? find("#home-period-view");
    case "date":
      return find("#home-week button[data-history-cell]", (el) => el.dataset.historyCell === annotation.date + ":header");
    case "cell":
      return find("#home-week [data-history-cell]", (el) => el.dataset.historyCell === `${annotation.date}:${annotation.lead}`);
    case "result":
      return find("#home-ask-result") ?? find("#home-weather-search");
    case "readings":
      return find("#home-weather-search .weather-match-readings, #home-ask-result .weather-match-readings") ?? find("#home-now");
    default:
      return undefined;
  }
}

// Overlay nodes never capture pointer input and remain outside the accessibility tree.
export function createAskAnnotations({ root = document } = {}) {
  const doc = root.ownerDocument ?? root;
  const view = doc.defaultView;
  let active = [];
  let mounted = new Map();
  let queued = false;
  const observer = view?.MutationObserver ? new view.MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      refresh();
    });
  }) : null;

  function remove(element, markup) {
    for (const overlay of markup.effects.values()) overlay.remove();
    if (markup.anchored) element.classList.remove("ask-annotation-anchor");
  }

  function refresh() {
    if (!active.length) return;
    const wanted = new Map();
    for (const annotation of active) {
      const element = findAskAnnotationTarget(root, annotation);
      if (!element) continue;
      if (!wanted.has(element)) wanted.set(element, new Set());
      wanted.get(element).add(annotation.effect);
    }
    for (const [element, markup] of mounted) {
      if (wanted.has(element)) continue;
      remove(element, markup);
      mounted.delete(element);
    }
    for (const [element, effects] of wanted) {
      if (!mounted.has(element)) {
        const anchored = view?.getComputedStyle(element).position === "static";
        if (anchored) element.classList.add("ask-annotation-anchor");
        mounted.set(element, { anchored, effects: new Map() });
      }
      const markup = mounted.get(element);
      for (const [effect, overlay] of markup.effects) {
        if (effects.has(effect) && overlay.parentNode === element) continue;
        overlay.remove();
        markup.effects.delete(effect);
      }
      for (const effect of effects) {
        if (markup.effects.has(effect)) continue;
        const overlay = doc.createElement("span");
        overlay.className = `ask-annotation ask-annotation--${effect}`;
        overlay.setAttribute("aria-hidden", "true");
        element.append(overlay);
        markup.effects.set(effect, overlay);
      }
    }
  }

  function clear() {
    observer?.disconnect();
    active = [];
    for (const [element, markup] of mounted) remove(element, markup);
    mounted = new Map();
  }

  function show(descriptors) {
    clear();
    active = normalizeAskAnnotations(descriptors);
    if (!active.length) return;
    refresh();
    observer?.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "data-date", "data-history-cell"] });
  }

  return { show, refresh, clear, destroy: clear };
}

/**
 * A bounded semantic snapshot of the rendered weather surface. It excludes
 * chat, inputs, personalized labels, hidden/off-strip cells, and raw markup.
 */
export function inspectAskWeatherUi({ root = document, target = "grid", date, offset = 0 } = {}) {
  const grid = findAskAnnotationTarget(root, { target: "grid" });
  const selected = grid?.querySelector(".home-history-strip[data-selected-column]")?.dataset.selectedColumn;
  const cells = [];
  for (const cell of grid?.querySelectorAll("button[data-history-cell][data-grid-reading]") ?? []) {
    if (cells.length === 110) break;
    if (!visible(cell) || cell.tabIndex < 0) continue;
    const [date, rawLead, extra] = cell.dataset.historyCell.split(":");
    const lead = Number(rawLead);
    if (extra != null || !validDate(date) || String(lead) !== rawLead || !Number.isInteger(lead) || lead < -1 || lead > 10) continue;
    const reading = cell.dataset.gridReading;
    if (!["station", "estimate", "current", "forecast"].includes(reading)) continue;
    const label = cell.getAttribute("aria-label")?.trim().slice(0, 230);
    if (!label) continue;
    const primaryTemp = cell.querySelector?.(".revision-cell-temperatures > strong")?.textContent?.trim();
    const lowTemp = cell.querySelector?.(".revision-cell-temperatures > span")?.textContent?.trim();
    const row = { target: "cell", date, lead, reading, label };
    if (primaryTemp && /^≈?[−-]?\d+°$/.test(primaryTemp)) row.temperature = primaryTemp;
    if (lowTemp && /^≈?[−-]?\d+°$/.test(lowTemp)) row.low = lowTemp;
    cells.push(row);
  }
  const available = ["grid", "result", "readings"].filter((target) => findAskAnnotationTarget(root, { target }));
  if (cells.length) available.push("cell");
  const dates = [...new Set(cells.map((cell) => cell.date))].filter((date) =>
    findAskAnnotationTarget(root, { target: "date", date }));
  if (dates.length) available.push("date");
  const rows = ["grid", "date", "cell"].includes(target) ? cells.filter((cell) => date == null || cell.date === date) : [];
  const start = Number.isInteger(offset) ? Math.max(0, Math.min(rows.length, offset)) : 0;
  const result = {
    selectedDate: validDate(selected) ? selected : null, targets: available, dates,
    cells: [], visibleCount: rows.length, nextOffset: null,
  };
  for (const row of rows.slice(start, start + 16)) {
    result.cells.push(row);
    if (JSON.stringify(result).length > 2450) {
      result.cells.pop();
      break;
    }
  }
  const next = start + result.cells.length;
  if (next < rows.length) result.nextOffset = next;
  return result;
}
