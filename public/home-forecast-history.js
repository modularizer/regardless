import { createDatePreload } from "./home-date-preload.js";
import { comparisonYears } from "./weather-path.js";
import { dateText, temp } from "./same-date-weather.js";
import { forecastVintageAge, forecastVintageOpacity } from "./forecast-grid.js";
import { isCalendarWeekend } from "./home-day-carousel.js";
import { renderForecastVolatility } from "./forecast-volatility.js";
/** Paint forecast leads in the very same horizontally scrolling track as the day tiles. */
import { bindPeriodOptions, markPeriodOptions, mountColumnHighlight, periodCellPreview, periodGrid } from "./home-forecast-periods.js";
import { attachWeatherFields } from "./home-storm-fields.js";
import { fieldRoleSuffix, homeForecastBoundaryOptions, weatherFieldTraces } from "./home-storm-traces.js";
import { leadAtlas, latestWeatherScene } from "./forecast-weather-art.js";
import { homeForecastIconReading } from "./home-precipitation.js";
import { weatherIcon, weatherIconLabels } from "./weather-icon.js";
import {
  applyFieldMarker,
  bindWeatherPreview,
  dismissWeatherPreviewWithin,
  forecastCellMark,
  dailyCellPreview,
  hasWeatherReading,
  openWeatherDetails,
  repaintWeatherPreview,
  stormTimingMark,
  weatherPreviewName,
} from "./home-weather-preview.js";

const make = (tag, className) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};
const dayMs = 86_400_000;
function tooEarlyForLead(date, today, lead) {
  return lead > 0 && Date.parse(date) - Date.parse(today) > lead * dayMs;
}

/** Actuals stay in row zero; forecasts issued after today cannot exist yet. */
export function readingInHistoryRow(day, today, lead, archivedDay, current) {
  if (lead === 0) {
    if (day.date < today) return day;
    if (day.date === today && (!current?.time || current.time.startsWith(today)) && (hasWeatherReading(current) || current?.observed))
      return { ...current, kind: "current" };
    return null;
  }
  if (tooEarlyForLead(day.date, today, lead)) return null;
  if (day.date >= today && day.forecastLead === lead && hasWeatherReading(day)) return day;
  return archivedDay;
}

export function searchMatchActual(day, match) {
  if (day.date !== match?.date || match.kind !== "station" || match.reportKind === "storm") return day;
  if (!hasWeatherReading(day)) return match;
  if (day.kind !== "station" && day.kind !== "estimate") return match;
  const measurements = {};
  for (const metric of ["rainMm", "snowfallCm", "precipitationMm"]) {
    if (Number.isFinite(match[metric]) && (day.kind === "estimate" || !Number.isFinite(day[metric]))) measurements[metric] = match[metric];
  }
  if (!Object.keys(measurements).length) return day;
  const estimatedContext = day.kind === "estimate";
  return {
    ...day,
    ...measurements,
    estimatedContext,
    ...(estimatedContext ? { temperatureEstimated: Number.isFinite(day.high) || Number.isFinite(day.low), hourly: undefined } : {}),
    source: [...new Set([match.source, day.source].filter(Boolean))].join(" + "),
  };
}

function historicalCellModel(day, date, lead, today, source) {
  const model = dailyCellPreview(day, date, lead, today, source);
  if ((lead !== 0 || day?.kind === "station" || day?.observed) && !model.missing) {
    model.showHourly = true;
    model.hourly = day?.hourly;
  }
  return model;
}

export function isFinalWeatherCell(day, lead) {
  return hasWeatherReading(day) && (lead <= 0 || day.forecastLead === lead);
}

let clipSequence = 0;
function clipAvailableWeather(art, matrix, unavailable) {
  const ns = "http://www.w3.org/2000/svg";
  const clip = document.createElementNS(ns, "clipPath");
  const id = "historyActualClip" + ++clipSequence;
  clip.id = id;
  const rows = matrix.length;
  const row = art.viewBox.baseVal.height / rows;
  const columnCount = matrix[0].length;
  const width = art.viewBox.baseVal.width;
  const rect = (x, y, w, h) => {
    const el = document.createElementNS(ns, "rect");
    for (const [key, value] of Object.entries({ x, y, width: w, height: h })) el.setAttribute(key, value);
    clip.append(el);
  };
  // Merge adjacent legal areas within each band so artwork remains continuous, never rectangular cells.
  matrix.forEach((entries, r) => {
    let from = -1;
    for (let column = 0; column <= columnCount; column++) {
      const available = column < columnCount && !unavailable(column, r) && (r !== 0 || hasWeatherReading(entries[column].day));
      if (available && from < 0) from = column;
      if (!available && from >= 0) {
        rect((from * width) / columnCount, r * row, ((column - from) * width) / columnCount, row);
        from = -1;
      }
    }
  });
  art.firstElementChild.append(clip);
  art.lastElementChild.setAttribute("clip-path", "url(#" + id + ")");
  return art;
}

/** Keep a row only if it contains a reading in the visible time window. */
export function availableWeatherRows(leads, columns, visible, pending = () => false) {
  return leads.flatMap((lead, row) =>
    columns.some((column, col) => visible(col) && (hasWeatherReading(column[row]) || pending(col, lead))) ? [{ lead, row }] : [],
  );
}

/** Index ERA5 readings against the same columns the forecast track already has, not a second grid. */
export function annualForecastRows(data) {
  if (!Array.isArray(data?.columns) || !Array.isArray(data?.rows)) return null;
  const rows = data.rows.filter((row) => Number.isInteger(row?.yearsAgo) && row.yearsAgo > 0 && Array.isArray(row.cells));
  const leads = [0, ...rows.map((row) => row.yearsAgo)];
  const byDate = new Map(
    data.columns.map((date, column) => [
      date,
      new Map(
        rows.map((row) => {
          const cell = row.cells[column];
          return [
            row.yearsAgo,
            cell?.weather && cell.date ? { ...cell.weather, date: cell.date, kind: "estimate", source: data.source } : null,
          ];
        }),
      ),
    ]),
  );
  return { leads, byDate, source: data.source ?? "ERA5 via Open-Meteo" };
}

export function annualYearLabel(dates, yearsAgo) {
  const years = [...new Set(dates.map((date) => Number(date.slice(0, 4)) - yearsAgo))];
  return years.length > 1 ? years[0] + "/" + String(years.at(-1)).slice(-2) : String(years[0] ?? "");
}

function paintLeadKey(host, leads, period, annualYears) {
  const shell = host.closest(period ? ".home-period-view" : ".home-day-slider");
  if (!shell) return;
  let key = shell.querySelector(":scope > .history-lead-key");
  if (!key && leads.length) {
    key = make("div", "history-lead-key");
    key.setAttribute("aria-hidden", "true"); // Cells already announce the lead.
    shell.append(key);
  }
  if (!key) return;
  key.hidden = !leads.length;
  key.style.setProperty("--lead-label-rows", leads.length);
  key.replaceChildren(
    ...leads.map((lead) => {
      const label = make("span");
      label.dataset.leadLabel = String(lead);
      label.textContent = annualYears ? annualYearLabel(annualYears, lead) : lead < 0 ? "Now" : lead + "d";
      return label;
    }),
  );
}

function paint(host, geometry, byDate, source, mode) {
  const { stack, width, offset, today, selected, period, annual } = geometry;
  const dayFor = (col) => (period ? selected : stack[col].date);
  const opacityAt = (col, row) => (annual ? 1 : forecastVintageOpacity(forecastVintageAge(dayFor(col), today, leads[row])));
  const allLeads = annual?.leads ?? [
    0,
    ...(geometry.includeLatest ? [-1] : []),
    ...Array.from({ length: geometry.horizon ?? 10 }, (_, i) => i + 1),
  ];
  const active = document.activeElement?.dataset?.historyCell;
  const impossibleLead = (col, lead) => {
    if (annual) return false;
    return period ? lead > 0 && stack[col].ends - lead * dayMs > geometry.asOf : tooEarlyForLead(stack[col].date, today, lead);
  };
  const columns = stack.map((day, col) =>
    allLeads.map((lead) => {
      if (annual) return lead === 0 ? day : annual.byDate.get(day.date)?.get(lead);
      if (impossibleLead(col, lead)) return null;
      const reading = lead > (geometry.archiveHorizon ?? Infinity) ? null : byDate.get(day.date)?.get(lead);
      const actual = lead === 0 ? searchMatchActual(day, geometry.match) : day;
      return period ? reading : readingInHistoryRow(actual, today, lead, reading, geometry.current);
    }),
  );
  const loading = (col, lead) => {
    if (period || annual || impossibleLead(col, lead)) return false;
    const day = stack[col];
    if (!geometry.visible.includes(day.date)) return false;
    return lead === 0
      ? day.date < today && day.kind === "loading"
      : lead > 0 && lead <= (geometry.archiveHorizon ?? Infinity) && geometry.archivePending?.(day.date) === true;
  };
  const displayed = annual?.chosen
    ? allLeads.map((lead, row) => ({ lead, row }))
    : availableWeatherRows(allLeads, columns, (col) => period || geometry.visible.includes(stack[col].date), loading);
  if (
    !annual &&
    !period &&
    geometry.todayDetail &&
    stack.some(({ date }) => date === today && geometry.visible.includes(date)) &&
    !displayed.some(({ lead }) => lead === 0)
  )
    displayed.unshift({ lead: 0, row: 0 });
  const leads = displayed.map(({ lead }) => lead);
  const impossible = (col, row) => impossibleLead(col, leads[row]);
  const matrix = displayed.map(({ row }) => columns.map((column) => ({ day: column[row] })));
  const frame = host.closest(period ? "#home-period-view" : ".home-week");
  frame.style.setProperty("--history-rows", Math.max(1, matrix.length));
  const awaitingRows = displayed.filter(
    ({ row, lead }) =>
      !columns.some((column, col) => (period || geometry.visible.includes(stack[col].date)) && hasWeatherReading(column[row])) &&
      columns.some((_, col) => loading(col, lead)),
  ).length;
  frame.style.setProperty("--history-awaiting-rows", awaitingRows);
  frame.dataset.historyDepth = String(matrix.length > 8 ? 10 : 7);
  paintLeadKey(host, leads, period, annual && geometry.visible);
  if (!matrix.length) {
    repaintWeatherPreview(host, () => host.replaceChildren());
    return;
  }
  const ribbon = make("div", "home-history-strip");
  if (period) ribbon.style.width = "100%";
  else {
    ribbon.style.width = width * stack.length + "px";
    ribbon.style.left = offset + "px";
  }
  ribbon.style.setProperty("--dates", stack.length);
  ribbon.dataset.forecastColumns = stack.map((day) => day.date).join(" ");
  if (!period && !annual) {
    ribbon.dataset.gridToday = today;
    ribbon.dataset.gridLeads = leads.join(" ");
  }
  if (!period) ribbon.dataset.selectedColumn = selected;
  const scene =
    !period &&
    !annual &&
    latestWeatherScene(
      stack,
      matrix.length,
      geometry.outlookHours,
      (col, row) => impossible(col, row) || (leads[row] === 0 && stack[col].date > today),
      geometry.outlookScene,
    );
  if (scene) {
    ribbon.append(scene);
    // The illustration only uses the empty side of the staircase. Keep one
    // readable daily forecast cue in that same column on small screens,
    // even when atmospheric details in the image become too small.
    const outlook = make("div", "home-outlook-cues");
    outlook.setAttribute("aria-hidden", "true");
    stack.forEach((day, col) => {
      if (day.date <= today || !(impossible(col, 0) || leads[0] === 0)) return;
      const reading = homeForecastIconReading(day);
      if (!Object.hasOwn(weatherIconLabels, reading.condition)) return;
      const marker = make("span", "home-outlook-cue");
      marker.style.gridColumn = String(col + 1);
      marker.dataset.outlookDate = day.date;
      marker.append(weatherIcon(reading, "us", { windDisplay: "off" }));
      outlook.append(marker);
    });
    if (outlook.childElementCount) ribbon.append(outlook);
  }
  if (!period) {
    const weekends = make("div", "revision-weekends");
    weekends.setAttribute("aria-hidden", "true");
    weekends.style.setProperty("--weekend-rows", String(leads.length));
    stack.forEach(({ date }, col) => {
      if (!isCalendarWeekend(date)) return;
      const edge = make("span", "revision-weekend-edge");
      edge.style.gridColumn = String(col + 1);
      const weekday = new Date(date + "T12:00:00Z").getUTCDay();
      edge.dataset.side = weekday === 6 ? "start" : "end";
      weekends.append(edge);
      const band = make("span", "revision-weekend");
      band.style.gridColumn = String(col + 1);
      const first = leads.findIndex((lead, row) => !impossible(col, row) && (annual || lead !== 0 || date <= today));
      if (first < 0) return;
      band.style.gridRow = first + 1 + " / -1";
      weekends.append(band);
    });
    if (weekends.childElementCount) ribbon.append(weekends);
  }

  const extent = displayed.at(-1).row - displayed[0].row;
  const steps = Math.max(1, displayed.length - 1);
  const vintage = {
    firstAge: annual ? 0 : (Date.parse(today) - Date.parse(dayFor(0))) / dayMs + displayed[0].row,
    daysPerRow: annual ? 0 : extent / steps || 1,
    daysPerColumn: period || annual ? 0 : 1,
    extraRow: geometry.includeLatest,
  };
  if (mode === "art") {
    const hideArt = (col, row) =>
      impossible(col, row) ||
      (!annual ? isFinalWeatherCell(matrix[row][col].day, leads[row]) : leads[row] === 0 && hasWeatherReading(matrix[row][col].day));
    ribbon.append(clipAvailableWeather(leadAtlas(matrix, vintage), matrix, hideArt));
  }
  const finalAt = (col, row) =>
    annual ? leads[row] === 0 && hasWeatherReading(matrix[row][col].day) : isFinalWeatherCell(matrix[row][col].day, leads[row]);
  const latest = (col, row) => !annual && leads[row] !== 0 && finalAt(col, row);
  const volatility = homeForecastBoundaryOptions(matrix, leads, impossible, geometry.forecastSource, opacityAt, period);
  const traces =
    mode === "fields" && !annual
      ? weatherFieldTraces(matrix, volatility, (col) => period || geometry.visible.includes(stack[col].date), latest)
      : null;
  const latestTints = new Map();
  const fields =
    mode === "fields" &&
    attachWeatherFields(ribbon, matrix, {
      eligible: (col, row) => !traces?.role(col, row),
      archived: (col, row) => traces?.role(col, row),
      visible: (col) => period || geometry.visible.includes(stack[col].date),
      opacityAt,
      vintage: !annual && extent === displayed.length - 1 ? vintage : undefined,
      joinRows: !annual,
      latest,
      latestTints,
      registerGroups: traces?.registerGroups,
    });
  const hits = make("div", "revision-hits");
  for (const [row, entries] of matrix.entries()) {
    const lead = leads[row];
    for (const [i, entry] of entries.entries()) {
      const notIssued = impossible(i, row);
      if (notIssued || (scene && leads[row] === 0 && stack[i].date > today)) {
        const blank = make("span", "revision-unissued");
        blank.setAttribute("aria-hidden", "true");
        if (!period && !annual && notIssued) blank.dataset.gridUnissued = "";
        hits.append(blank);
        continue;
      }
      const date = stack[i].date;
      const reading = entry.day;
      if (loading(i, lead) && !hasWeatherReading(reading)) {
        const placeholder = make("span", "revision-loading-cell");
        placeholder.setAttribute("aria-hidden", "true");
        placeholder.dataset.gridLoading = date + ":" + lead;
        hits.append(placeholder);
        continue;
      }
      const model = annual
        ? {
            annual: true,
            day: reading,
            date: lead === 0 ? date : (reading?.date ?? date),
            label:
              lead > 0
                ? annualYearLabel([date], lead) + " · Historical estimate"
                : date >= today
                  ? "Selected year · Forecast"
                  : reading?.kind === "estimate"
                    ? "Selected year · Historical estimate"
                    : "Selected year",
            source: lead === 0 ? reading?.source : annual.source,
            missing: hasWeatherReading(reading) ? "" : "No reading for this date",
          }
        : period
          ? periodCellPreview(reading, selected, stack[i].clock, lead, source, period)
          : historicalCellModel(reading, date, lead, today, source);
      if (
        (period || annual) &&
        ((!annual && lead !== 0) || reading?.kind === "station" || reading?.observed || (annual && reading?.hourly?.length)) &&
        !model.missing
      ) {
        model.showHourly = true;
        model.hourly = period ? geometry.hourlyByLead?.get(lead) : reading?.hourly;
      }
      const hit = make("button", !annual && reading?.kind === "estimate" ? "revision-estimated" : undefined);
      hit.type = "button";
      hit.dataset.historyCell = date + ":" + lead;
      hit.dataset.forecastColumn = date;
      hit.dataset.weatherCell =
        annual && lead > 0 ? "year-" + (Number(date.slice(0, 4)) - lead) : lead === 0 ? "actual" : lead === -1 ? "latest" : lead + "d";
      if (!period && !annual) {
        hit.dataset.gridLead = String(lead);
        if (hasWeatherReading(reading)) {
          hit.dataset.gridReading =
            reading?.observed || reading?.kind === "station"
              ? "station"
              : reading?.kind === "estimate"
                ? "estimate"
                : lead === 0
                  ? "current"
                  : "forecast";
        }
        if (latest(i, row)) hit.dataset.gridLatest = "";
      }
      if (annual) hit.dataset.yearBand = lead === 0 ? "reference" : row % 2 === 0 ? "alternate" : "regular";
      if (lead > 0 && hasWeatherReading(reading)) hit.style.setProperty("--forecast-opacity", opacityAt(i, row));
      if (reading?.kind === "current") hit.classList.add("revision-current");
      if (latest(i, row)) {
        hit.classList.add("revision-latest");
        const tint = latestTints.get(row + ":" + i);
        if (tint) {
          hit.dataset.latestField = tint.kind;
          hit.style.setProperty("--latest-field-light", tint.light);
          hit.style.setProperty("--latest-field-deep", tint.deep);
          hit.style.setProperty("--latest-field-edge", tint.edge);
        }
      }
      const stormRole = traces?.role(i, row);
      hit.setAttribute("aria-label", weatherPreviewName(model) + fieldRoleSuffix(stormRole));
      hit.tabIndex = period || geometry.visible.includes(date) ? 0 : -1;
      const final = finalAt(i, row);
      if (mode === "cells" || mode === "fields" || hasWeatherReading(reading)) {
        hit.classList.add("revision-ordinary-cell");
        if (mode === "art") hit.classList.add(final ? "revision-art-final" : "revision-art-reveal");
        if (!annual && lead === 0 && hasWeatherReading(entry.day)) hit.classList.add("revision-actual");
        const marker = forecastCellMark(entry.day);
        if (fields && !final) applyFieldMarker(hit, marker, fields.get(row + ":" + i) ?? stormRole);
        hit.append(marker);
      }
      const timing = !period && !annual && lead > 0 && stormTimingMark(reading);
      if (timing) hit.append(timing);
      if (!annual && !period && lead === 0 && date === today && geometry.todayDetail) {
        hit.setAttribute("aria-label", "Today · Readings and forecast");
        hit.setAttribute("aria-haspopup", "dialog");
        hit.addEventListener("click", () => openWeatherDetails(geometry.todayDetail(stack[i]), hit));
      } else bindWeatherPreview(hit, model);
      hits.append(hit);
    }
  }
  for (const state of ["selected", "hover"]) {
    const mark = make("span", "revision-column-" + state);
    mark.hidden = true;
    mark.setAttribute("aria-hidden", "true");
    ribbon.append(mark);
  }
  ribbon.append(hits);
  const boundaryOptions = annual
    ? { ...volatility, showStorms: false, firstHorizontalRow: 1, eligible: (col, row) => hasWeatherReading(matrix[row]?.[col]?.day) }
    : { ...volatility, showStorms: !period && !traces };
  const boundaries = renderForecastVolatility(matrix, boundaryOptions);
  traces?.append(ribbon);
  if (boundaries.firstElementChild) ribbon.append(boundaries);
  repaintWeatherPreview(host, () => host.replaceChildren(ribbon));
  if (active) [...hits.children].find((item) => item.dataset.historyCell === active)?.focus({ preventScroll: true });
}

/** A zoom step scales both calendar axes, while keeping the data and
 * actual forecast issue lead unchanged. Explicit history URLs win over
 * the device's saved zoom preference. */
export const FORECAST_ZOOM = Object.freeze([
  Object.freeze({ columns: 3, days: 3 }),
  Object.freeze({ columns: 4, days: 5 }),
  Object.freeze({ columns: 6, days: 7 }),
  Object.freeze({ columns: 8, days: 10 }),
]);

export function forecastZoomLevel(days, saved, compact) {
  const explicit = FORECAST_ZOOM.findIndex((step) => step.days === days);
  if (explicit >= 0) return explicit;
  if (Number.isInteger(saved) && saved >= 0 && saved < FORECAST_ZOOM.length) return saved;
  return compact ? 1 : 3;
}

export function visibleForecastDepth(horizon, stack, visible) {
  const dates = new Set(visible);
  return Math.max(horizon, ...stack.filter((day) => dates.has(day.date)).map((day) => day.forecastLead ?? 0));
}

export function mountHomeForecastHistory({
  load,
  loadPeriod,
  loadYears,
  timezone,
  selectDate,
  initial = {},
  onViewChange = () => {},
  onZoomChange = () => {},
}) {
  const track = document.getElementById("home-forecast-history");
  const detail = document.querySelector("[data-revision-detail]");
  const syncHighlight = mountColumnHighlight(document.getElementById("home-days"), track, selectDate);
  const week = track.closest(".home-week");
  const main = track.closest("main");
  const periodView = document.getElementById("home-period-view");
  const periodChart = document.getElementById("home-period-chart");
  const periodHours = document.getElementById("home-period-hours");
  const periodRail = periodHours.parentElement;
  const axisPanel = document.getElementById("home-axes");
  const yearTools = document.querySelector(".home-year-tools");
  const yearDetail = yearTools.querySelector("[data-year-detail]");
  const yearButtonOpen = yearTools.querySelector("[data-year-picker]");
  const yearPicker = document.getElementById("home-year-picker");
  const yearChoices = yearPicker.querySelector(".home-year-pick-grid");
  const yearEntry = yearPicker.querySelector("[data-year-entry]");
  const yearInput = yearEntry.querySelector("input");
  const yearPickStatus = yearPicker.querySelector("[data-year-pick-status]");
  const yearRetry = yearTools.querySelector("[data-year-retry]");
  const yearButton = document.getElementById("home-compare-open");
  const yearCache = new Map();
  let annualMode = initial.view === "years",
    annualMore = initial.years === "all",
    annualYears = comparisonYears(initial.years),
    annualRequest,
    annualWait,
    annualError;
  let periodSize = [1, 3, 6, 12].includes(initial.hours) ? initial.hours : 0;
  const zoomTools = document.getElementById("home-grid-zoom");
  const zoomOut = zoomTools?.querySelector("[data-grid-zoom-out]");
  const zoomIn = zoomTools?.querySelector("[data-grid-zoom-in]");
  const zoomPreference = "regardless.home.forecast-grid.zoom.v1";
  const compactGrid = window.matchMedia("(max-width: 560px)");
  let savedZoom;
  try {
    const saved = localStorage.getItem(zoomPreference);
    if (saved !== null) savedZoom = Number(saved);
  } catch {
    /* The grid works without storage. */
  }
  let zoom = forecastZoomLevel(initial.days, savedZoom, compactGrid.matches);
  let automaticZoom =
    FORECAST_ZOOM.every((step) => step.days !== initial.days) &&
    !(Number.isInteger(savedZoom) && savedZoom >= 0 && savedZoom < FORECAST_ZOOM.length);
  let horizon = FORECAST_ZOOM[zoom].days;

  function setZoom(level, remember = true) {
    if (!Number.isInteger(level) || level < 0 || level >= FORECAST_ZOOM.length || level === zoom) return;
    zoom = level;
    horizon = FORECAST_ZOOM[zoom].days;
    if (remember) {
      automaticZoom = false;
      try {
        localStorage.setItem(zoomPreference, String(zoom));
      } catch {
        /* Keep the session choice. */
      }
    }
    painted = undefined;
    applyMode();
    onZoomChange();
    onViewChange();
  }
  zoomOut?.addEventListener("click", () => setZoom(zoom + 1));
  zoomIn?.addEventListener("click", () => setZoom(zoom - 1));
  compactGrid.addEventListener("change", () => {
    if (automaticZoom) setZoom(forecastZoomLevel(undefined, undefined, compactGrid.matches), false);
  });
  let periodPending, periodTicket, periodResult;
  bindPeriodOptions(axisPanel, (key, value) => {
    if (key === "period") {
      periodSize = value;
      applyMode();
      onViewChange();
    } else {
      setZoom(FORECAST_ZOOM.findIndex((step) => step.days === value));
    }
  });
  const periodHasLatest = () => selected?.selected >= selected?.today;
  const renderPeriods = periodGrid({ periodView, periodHours, periodChart, timezone, detail });
  const drawPeriods = () => periodResult && renderPeriods(periodResult, horizon, mode, paint);
  function showPeriods() {
    if (annualMode || !selected?.selected || !periodSize || mode === "single") return;
    const key = place + "/" + selected.observationSource + "/" + selected.selected + "/" + periodSize;
    if (periodTicket === key) return;
    periodTicket = key;
    periodPending?.abort();
    const request = new AbortController();
    periodPending = request;
    periodResult = null;
    dismissWeatherPreviewWithin(periodChart);
    periodChart.replaceChildren();
    periodHours.replaceChildren();
    periodView.style.setProperty("--history-rows", horizon + (periodHasLatest() ? 2 : 1));
    periodRail.scrollLeft = 0;
    periodView.style.setProperty("--period-columns", 1);
    detail.textContent = "Loading forecast history…";
    void loadPeriod(selected.selected, periodSize, request.signal)
      .then((data) => {
        if (request.signal.aborted) return;
        periodResult = data;
        drawPeriods();
      })
      .catch(() => {
        if (request.signal.aborted) return;
        periodTicket = null;
        detail.textContent = "Forecast history unavailable.";
      });
  }
  const byDate = new Map();
  const loaded = new Set();
  const attempted = new Set();
  const modeButtons = [...document.querySelectorAll("#home-forecast-menu [data-history-mode]")];
  const preference = "regardless.home.forecast-history.view.v2";
  const scenePreference = "regardless.home.forecast-history.scene.v1";
  const scenePanel = document.getElementById("home-scenes");
  const sceneButtons = [...(scenePanel?.querySelectorAll("button[data-outlook-scene]") ?? [])];
  let outlookScene = "valley";
  const updateSceneButtons = () =>
    sceneButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.outlookScene === outlookScene)));

  let mode = "fields";
  try {
    const saved = localStorage.getItem(preference);
    const scene = localStorage.getItem(scenePreference);
    if (sceneButtons.some((button) => button.dataset.outlookScene === scene)) outlookScene = scene;
    if (saved === "art" || saved === "cells" || saved === "single" || saved === "fields") mode = saved;
  } catch {
    // This view still works when private browsing blocks storage.
  }
  if (["fields", "art", "cells", "single"].includes(initial.view)) mode = initial.view;
  if (sceneButtons.some((button) => button.dataset.outlookScene === initial.landscape)) outlookScene = initial.landscape;
  const view = () => ({
    view: annualMode ? "years" : mode,
    hours: periodSize,
    days: horizon,
    landscape: outlookScene,
    years: annualMode ? yearSelection() : null,
  });
  let searchMatch, settledEnd;
  let selected,
    place,
    waiting,
    unavailable,
    revision = 0,
    painted,
    source = "NOAA GFS · Open-Meteo";
  const defaultLeads = () => (annualMore ? [...Array.from({ length: 10 }, (_, i) => i + 1), 20] : [1, 2, 5, 10, 20]);
  const yearSelection = () => (annualYears ? annualYears.join(",") || "none" : annualMore ? "all" : null);
  const focusYear = () => Number((selected?.selected ?? selected?.today ?? "").slice(0, 4));
  const activeYears = () =>
    annualYears?.filter((year) => year < focusYear()) ??
    defaultLeads()
      .map((lead) => focusYear() - lead)
      .filter((year) => year >= 1940);
  function refreshYearPicker() {
    const years = activeYears();
    yearButtonOpen.textContent = annualYears ? "Years · " + years.length : "Years";
    if (!yearPicker.open) return;
    for (const button of yearChoices.children) button.setAttribute("aria-pressed", String(years.includes(Number(button.textContent))));
    yearPickStatus.textContent = years.length + " selected";
  }
  function setYears(years) {
    annualYears = years;
    annualMore = false;
    painted = undefined;
    refreshYearPicker();
    draw();
    queueYears();
    onViewChange();
  }
  yearButtonOpen.addEventListener("click", () => {
    const buttons = Array.from({ length: Math.max(0, focusYear() - 1940) }, (_, i) => {
      const year = focusYear() - 1 - i;
      const button = make("button");
      button.type = "button";
      button.textContent = String(year);
      button.onclick = () => {
        const picks = activeYears();
        if (!picks.includes(year) && picks.length >= 12) {
          yearPickStatus.textContent = "Choose up to 12 years.";
          return;
        }
        setYears((picks.includes(year) ? picks.filter((y) => y !== year) : [...picks, year]).sort((a, b) => b - a));
      };
      return button;
    });
    yearChoices.replaceChildren(...buttons);
    yearInput.value = "";
    yearPicker.showModal();
    refreshYearPicker();
    yearChoices.scrollTop = 0;
  });
  yearPicker.querySelector("[data-year-default]").onclick = () => setYears(null);
  yearEntry.addEventListener("submit", (event) => {
    event.preventDefault();
    const list = yearInput.value.trim().replace(/\s*,\s*|\s+/g, ",");
    const picks = comparisonYears(list, focusYear());
    if (!picks || !picks.length) {
      yearPickStatus.textContent = "Enter up to 12 years earlier than " + focusYear() + ".";
      return;
    }
    setYears(picks);
    yearPicker.close();
  });
  function yearTarget() {
    if (!selected?.visible.length) return null;
    const columns = selected.visible;
    const date = columns.includes(selected.selected) ? selected.selected : columns[0];
    const extra = Math.min(4, 12 - columns.length);
    const padding = Math.max(0, Math.floor(extra / 2));
    const start = new Date(Date.parse(columns[0]) - padding * dayMs).toISOString().slice(0, 10);
    const targetYear = date.slice(0, 4);
    const years = annualYears ? annualYears.filter((y) => y < Number(targetYear)).join(",") || "none" : null;
    const variant = targetYear + ":" + (years ?? "default");
    return {
      key: place + "/" + variant + "/" + columns.join("/"),
      variant,
      ...(years ? { years } : {}),
      visible: columns,
      date,
      start,
      columns: String(Math.min(12, columns.length + Math.max(0, extra))),
    };
  }
  function savedYears(target) {
    if (yearCache.has(target.key)) return yearCache.get(target.key);
    // Each read includes nearby dates so one swipe does not require another provider fetch.
    return [...yearCache.entries()]
      .reverse()
      .find(
        ([key, annual]) => key.startsWith(place + "/" + target.variant + "/") && target.visible.every((date) => annual.byDate.has(date)),
      )?.[1];
  }
  function yearStatus() {
    const target = yearTarget();
    yearRetry.hidden = !annualError || annualError !== target?.key;
    refreshYearPicker();
    if (!target || target.date < "1940-01-01") {
      yearDetail.textContent = target ? "Year comparisons start in 1940." : "Loading past years…";
      return;
    }
    if (annualError === target.key) {
      yearDetail.textContent = "Past years unavailable.";
      return;
    }
    if (target.years === "none") {
      yearDetail.textContent = "";
      return;
    }
    const exact = savedYears(target);
    if (!exact) {
      yearDetail.textContent = "Loading past years…";
      return;
    }
    const readings = exact.byDate.get(target.date);
    const highs = exact.leads
      .filter((lead) => lead >= 1 && lead <= 10)
      .map((lead) => readings?.get(lead)?.high)
      .filter(Number.isFinite);
    const avg = !annualYears && highs.length ? highs.reduce((sum, high) => sum + high, 0) / highs.length : null;
    yearDetail.textContent =
      (avg === null
        ? ""
        : dateText(target.date, { month: "short", day: "numeric" }) +
          " 10-year average high: " +
          temp(avg) +
          "F" +
          (highs.length < 10 ? " (" + highs.length + " dates)" : "") +
          " · ") + "Past years: ERA5 estimates.";
  }
  function queueYears() {
    if (!annualMode) return;
    clearTimeout(annualWait);
    const target = yearTarget();
    if (annualRequest && annualRequest.key !== target?.key) {
      annualRequest.controller.abort();
      annualRequest = null;
    }
    const cached = target && savedYears(target);
    yearStatus();
    if (!target || target.date < "1940-01-01" || target.years === "none" || cached || annualRequest || annualError === target.key) return;
    annualWait = setTimeout(async () => {
      if (!annualMode || yearTarget()?.key !== target.key) return;
      const request = { key: target.key, controller: new AbortController() };
      annualRequest = request;
      try {
        const { key, visible, variant, ...bounds } = target;
        const pack = annualForecastRows(await loadYears(bounds, request.controller.signal));
        if (annualRequest !== request) return;
        if (!pack) throw new Error("Missing annual rows");
        yearCache.set(key, pack);
        if (yearCache.size > 24) yearCache.delete(yearCache.keys().next().value);
        annualError = null;
        revision++;
        draw();
      } catch {
        if (annualRequest === request && !request.controller.signal.aborted) annualError = request.key;
      } finally {
        if (annualRequest === request) {
          annualRequest = null;
          yearStatus();
        }
      }
    }, 140);
  }
  yearRetry.addEventListener("click", () => {
    annualError = null;
    queueYears();
  });

  function archiveDetail() {
    if (annualMode || periodSize) return;
    if (searchMatch?.date !== selected?.selected || !searchMatch) {
      detail.textContent = unavailable ? "Forecast archive unavailable." : "";
      return;
    }
    const dated = byDate.get(searchMatch.date);
    if (dated && [...dated].some(([lead, day]) => lead > 0 && hasWeatherReading(day))) {
      detail.textContent = "";
    } else if (loaded.has(searchMatch.date) || (settledEnd && settledEnd === selected.end)) {
      detail.textContent = unavailable ? "Couldn’t load archived forecasts for this date." : "No archived forecasts for this date.";
    } else {
      detail.textContent = "Checking archived forecasts…";
    }
  }

  function draw() {
    // A compact phone may temporarily show only Now while all forecast rows
    // are placeholders. Finish painting with the last measured date/header width
    // so settling the archive can bring the table back without a tap.
    if (track.hidden || !selected?.width || !selected.stack.length) return;
    if (annualMode) {
      const target = yearTarget();
      const data = target?.date >= "1940-01-01" ? savedYears(target) : null;
      const all = data ?? { leads: [0], byDate: new Map(), source: "ERA5 via Open-Meteo" };
      const annual = annualYears
        ? { ...all, chosen: true, leads: [0, ...activeYears().map((year) => focusYear() - year)] }
        : annualMore
          ? all
          : { ...all, leads: all.leads.filter((lead) => [0, ...defaultLeads()].includes(lead)) };
      const key =
        "years/" +
        revision +
        "/" +
        target?.key +
        "/" +
        selected.selected +
        "/" +
        selected.offset +
        "/" +
        selected.width +
        "/" +
        yearSelection() +
        "/" +
        selected.stack.map((day) => [day.date, day.high, day.low, day.condition]).join("|");
      if (painted === key) return;
      painted = key;
      paint(track, { ...selected, annual }, byDate, annual.source, "fields");
      syncHighlight();
      return;
    }
    const { stack, offset, width } = selected;
    const depth = visibleForecastDepth(horizon, stack, selected.visible);
    const key =
      stack
        .map((item) =>
          [
            item.date,
            item.high,
            item.low,
            item.kind,
            item.condition,
            item.forecastLead,
            item.precipitationMm,
            item.windKmh,
            item.gustKmh,
            item.rainMm,
            item.snowfallCm,
            item.snowAccumulationMm,
            item.source,
          ].join(":"),
        )
        .join("|") +
      JSON.stringify(
        stack.map((day) => [
          day.stormTiming,
          day.daylight,
          day.moonlight,
          day.moonPhases,
          day.hourly,
          selected.outlookHours?.get(day.date),
        ]),
      ) +
      selected.visible.join("/") +
      "/" +
      offset +
      "/" +
      width +
      "/" +
      track.clientHeight +
      "/" +
      revision +
      "/" +
      selected.selected +
      "/" +
      selected.today +
      "/" +
      JSON.stringify(selected.current) +
      "/" +
      depth +
      "/" +
      horizon +
      "/" +
      mode +
      "/" +
      outlookScene;
    if (key === painted) return;
    painted = key;
    paint(
      track,
      {
        ...selected,
        horizon: depth,
        archiveHorizon: horizon,
        outlookScene,
        match: searchMatch,
        archivePending: (date) => !loaded.has(date) && !attempted.has(date),
      },
      byDate,
      source,
      mode,
    );
    syncHighlight();
    archiveDetail();
  }
  // The history API returns an eight-day pack ending at the supplied date.
  // Reuse its neighboring dates before requesting overlapping packs.
  const historyPreload = createDatePreload({
    has: (date) => loaded.has(date),
    load: ({ end, priority }, signal) => load(end, signal, priority),
    data(answer, { visible, dates }) {
      markAttempted(dates);
      if (visible) unavailable = Boolean(answer.archiveUnavailable);
      source = answer.source || source;
      if (!answer.archiveUnavailable) for (const date of answer.dates) loaded.add(date);
      for (const row of answer.forecasts)
        for (const day of row.days) {
          if (!byDate.has(day.date)) byDate.set(day.date, new Map());
          byDate.get(day.date).set(row.lead, day);
        }
      while (byDate.size > 128) {
        const date = byDate.keys().next().value;
        loaded.delete(date);
        byDate.delete(date);
      }
      while (loaded.size > 128) loaded.delete(loaded.keys().next().value);
      if (visible) updateHistoryResult();
    },
    failed(_error, { visible, dates }) {
      markAttempted(dates);
      if (visible) {
        unavailable = true;
        updateHistoryResult();
      }
    },
  });
  function markAttempted(dates) {
    for (const date of dates) attempted.add(date);
    while (attempted.size > 192) attempted.delete(attempted.keys().next().value);
  }
  function updateHistoryResult() {
    if (!selected) return;
    settledEnd = selected.end;
    archiveDetail();
    revision++;
    draw();
  }
  function read() {
    if (annualMode || track.hidden || !selected?.end || !selected?.visible[0]) {
      historyPreload.pause();
      return;
    }
    const last = new Date(selected.today + "T00:00:00Z");
    last.setUTCDate(last.getUTCDate() + 10);
    historyPreload.view(selected.visible[0], selected.end, "1940-01-01", last.toISOString().slice(0, 10));
  }
  function applyMode() {
    refreshYearPicker();
    const single = mode === "single" && !annualMode;
    const subdaily = Boolean(periodSize) && !single && !annualMode;
    const previous = week.dataset.historyScale;
    week.dataset.historyScale = subdaily ? "period" : "day";
    week.dataset.historyView = annualMode ? "fields" : mode;
    week.dataset.gridZoom = String(zoom);
    week.style.setProperty("--forecast-zoom-columns", FORECAST_ZOOM[zoom].columns);
    if (zoomTools) zoomTools.hidden = annualMode || subdaily;
    if (zoomOut) zoomOut.disabled = zoom === FORECAST_ZOOM.length - 1;
    if (zoomIn) zoomIn.disabled = zoom === 0;
    week.toggleAttribute("data-annual-comparison", annualMode);
    track.setAttribute("aria-label", annualMode ? "Same dates across past years" : "Forecast history");
    yearTools.hidden = !annualMode;
    yearButton.setAttribute("aria-pressed", String(annualMode));
    yearButton.textContent = annualMode ? "Back to forecasts" : "Compare years";
    week.style.setProperty("--history-rows", horizon + (subdaily ? 2 : 1));
    if (!subdaily) {
      if (previous === "period") detail.textContent = unavailable ? "Forecast archive unavailable." : "";
      periodPending?.abort();
      periodTicket = null;
      dismissWeatherPreviewWithin(periodChart);
    }
    track.hidden = single || subdaily;
    periodView.hidden = !subdaily;
    main.classList.toggle("history-open", !single);
    week.classList.toggle("history-visible", !single);
    markPeriodOptions(axisPanel, periodSize, horizon);
    axisPanel.hidden = single || annualMode;
    if (scenePanel) scenePanel.hidden = single || subdaily || annualMode;
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.historyMode === mode));
      button.closest(".forecast-menu-group").hidden = annualMode;
    }
    if (track.hidden) {
      dismissWeatherPreviewWithin(track);
      clearTimeout(waiting);
      historyPreload.pause();
    } else {
      draw();
      if (annualMode) queueYears();
      else void read();
    }
    if (subdaily && periodResult && periodTicket) drawPeriods();
    if (subdaily) showPeriods();
  }
  for (const button of modeButtons)
    button.addEventListener("click", () => {
      const next = button.dataset.historyMode;
      if (next === mode) return;
      mode = next;
      try {
        localStorage.setItem(preference, mode);
      } catch {
        /* Keep the view usable with storage disabled. */
      }
      applyMode();
      onViewChange();
    });
  for (const button of sceneButtons)
    button.addEventListener("click", () => {
      outlookScene = button.dataset.outlookScene;
      try {
        localStorage.setItem(scenePreference, outlookScene);
      } catch {
        /* Maintain this session's choice. */
      }
      updateSceneButtons();
      draw();
      onViewChange();
    });
  updateSceneButtons();
  applyMode();
  new ResizeObserver(() => requestAnimationFrame(draw)).observe(track);
  return {
    view,
    focusMatch(day) {
      if (searchMatch === day) return;
      searchMatch = day;
      revision++;
      if (day) archiveDetail();
      else if (!annualMode && !periodSize) archiveDetail();
    },
    headerPreview(day, today) {
      const { date, forecastLead } = day;
      if (date < today) {
        const actual = readingInHistoryRow(searchMatchActual(day, searchMatch), today, 0, null, selected?.current);
        return { band: "actual", model: historicalCellModel(actual, date, 0, today, source) };
      }
      if (forecastLead > 0 && hasWeatherReading(day)) {
        return { band: forecastLead + "d", model: historicalCellModel(day, date, forecastLead, today, source) };
      }
      // The current-conditions cell is not today’s daily forecast. When there is no
      // separate forecast tile, use the date header’s normal latest daily preview.
      return null;
    },
    showDailyHistory() {
      const changed = mode !== "fields" || periodSize !== 0 || annualMode;
      mode = "fields";
      periodSize = 0;
      if (annualMode) this.toggleYears(false);
      else if (changed) applyMode();
    },
    prepareTutorial() {
      const before = { mode, periodSize, annualMode };
      if (annualMode) this.toggleYears(false);
      mode = "fields";
      periodSize = 0;
      painted = undefined;
      dismissWeatherPreviewWithin(track);
      applyMode();
      return () => {
        mode = before.mode;
        periodSize = before.periodSize;
        painted = undefined;
        if (before.annualMode !== annualMode) this.toggleYears(before.annualMode);
        else applyMode();
      };
    },
    comparisonCard(question) {
      if (!annualMode || !selected?.selected) return null;
      const list = /^(?:(?:use|compare|select|show) (?:the years )?)(\d{4}(?:(?:\s*,\s*|\s+(?:and\s+)?)\d{4}){0,11})[.!]?$/i.exec(
        question.trim(),
      )?.[1];
      if (!list) return null;
      const years = comparisonYears(list.replace(/\s*,\s*|\s+(?:and\s+)?/gi, ","), focusYear());
      return years?.length ? { view: "years", date: selected.selected, years: years.join(",") } : null;
    },
    setYears(value) {
      const years = comparisonYears(value);
      if (years) setYears(years);
    },
    toggleYears(on = !annualMode) {
      if (on === annualMode) return;
      annualMode = on;
      painted = undefined;
      dismissWeatherPreviewWithin(track);
      clearTimeout(annualWait);
      clearTimeout(waiting);
      if (on) {
        historyPreload.pause();
      } else {
        annualRequest?.controller.abort();
        annualRequest = null;
      }
      applyMode();
    },
    show(placeKey, geometry) {
      if (place !== placeKey) {
        historyPreload.reset();
        clearTimeout(waiting);
        place = placeKey;
        byDate.clear();
        annualRequest?.controller.abort();
        annualRequest = null;
        annualError = null;
        loaded.clear();
        attempted.clear();
        settledEnd = null;
        unavailable = false;
        periodPending?.abort();
        periodTicket = null;
        periodResult = null;
        detail.textContent = "";
        revision++;
      }
      const changed = geometry.end !== selected?.end || geometry.visible[0] !== selected?.visible[0] || placeKey !== selected?.place;
      selected = { ...geometry, place: placeKey };
      draw();
      showPeriods();
      if (annualMode) queueYears();
      else if (changed) {
        clearTimeout(waiting);
        waiting = setTimeout(read, 100);
      }
    },
  };
}
