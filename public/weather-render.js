/** Turn loaded series into the plot, summary and labels. */
import { setEnvironmentHour } from "./environment.js";
import { windFrom } from "./icon-style.js";
import { setPersonalWeatherHour } from "./personal-weather-entries.js";
import { plot } from "./plot.js";
import { updateRecordsHour } from "./records.js";
import { weatherIcon } from "./weather-icon.js";
import { requestLongLead, resetLongLead } from "./weather-load.js";
import { updateSelectionLabels } from "./weather-panels.js";
import { renderScene, renderTable, stopPlayback } from "./weather-scene.js";
import {
  $,
  cell,
  content,
  fullTime,
  past,
  point,
  providerColors,
  recapStyle,
  shortNames,
  shortTime,
  show,
  state,
} from "./weather-state.js";

function ranges(series) {
  const times = series.filter((s) => s.kind !== "station").flatMap((s) => s.points.map((p) => Date.parse(p.time)));
  if (!times.length) return [...new Set(series.flatMap((s) => s.points.map((p) => Date.parse(p.time))))].sort((a, b) => a - b);
  const min = Math.min(...times),
    max = Math.max(...times);
  return Array.from({ length: 1 + (max - min) / 3600000 }, (_, i) => min + i * 3600000);
}

function buildRows(changes, selected, hour) {
  const groups = new Map();
  for (const s of [...state.data.series, ...(changes ? state.longSeries : [])]) {
    if (!changes && s.kind === "archived-lead" && s.leadDays !== selected) continue;
    if (changes && !["station", "reanalysis", "archived-run", "archived-lead"].includes(s.kind)) continue;
    let row = groups.get(s.id);
    if (!row) {
      row = {
        ...s,
        points: [],
        color:
          s.kind === "station"
            ? "#646866"
            : s.kind === "reanalysis"
              ? "#202a27"
              : (providerColors.get(s.id.replace(/-global$/, "")) ?? "#3756a1"),
      };
      groups.set(s.id, row);
    }
    if (changes) {
      const match = s.points.find((p) =>
        s.kind === "station" ? Math.abs(Date.parse(p.time) - hour) < 1800000 : Date.parse(p.time) === hour,
      );
      if (s.kind === "reanalysis" || s.kind === "station") {
        row.points = [{ x: 0, y: match?.value ?? null, time: match?.time }];
      } else row.points.push({ x: s.leadDays, y: match?.value ?? null, initializedAt: s.initializedAt, weather: match?.weather });
    } else row.points = s.points.map((p) => ({ x: Date.parse(p.time), y: p.value, weather: p.weather }));
  }
  return [...groups.values()].map((r) => ({ ...r, points: r.points.sort((a, b) => a.x - b.x) }));
}

export function averageError(row, ref) {
  if (!ref || !["archived-lead", "archived-run"].includes(row.kind)) return null;
  const values = new Map(ref.points.map((p) => [p.x, p.y]));
  const differences = row.points.flatMap((p) => {
    const y = values.get(p.x);
    return p.y !== null && y !== null && y !== undefined ? [Math.abs(p.y - y)] : [];
  });
  return differences.length ? [differences.reduce((a, b) => a + b, 0) / differences.length, differences.length] : null;
}

export function render(rebuild) {
  updateSelectionLabels();
  if (!state.data || content.hidden) return;
  const selected = Number($("lead").value);
  const changes = $("view").value === "changes" && past();
  const chartControls = document.querySelector(".chart-controls");
  let hour = $("hour");
  if (!hour) {
    const wrap = document.createElement("div");
    wrap.id = "hour-control";
    const trigger = cell("button", "Target hour");
    trigger.type = "button";
    trigger.className = "secondary selection-mode";
    trigger.dataset.selection = "control";
    trigger.dataset.control = "hour";
    trigger.setAttribute("aria-haspopup", "dialog");
    hour = cell("select", "");
    hour.id = "hour";
    hour.hidden = true;
    hour.setAttribute("aria-label", "Target hour");
    hour.addEventListener("change", () => {
      stopPlayback();
      state.archiveHour = Number(hour.value);
      resetLongLead();
      render(true);
    });
    wrap.append(trigger, hour);
    chartControls.append(wrap);
  }
  $("capture-control").hidden = !state.data.captures?.length;
  $("run-controls").hidden = !state.data.runAt;
  $("run-hour-control").hidden = !state.data.runAt;
  $("lead-control").hidden = changes || !!state.data.runAt || !past() || !$("lead").options.length;
  $("hour-control").hidden = !changes;
  const timeline = ranges(state.data.series);
  if (changes && rebuild) {
    if (!timeline.includes(state.archiveHour)) state.archiveHour = timeline[Math.floor(timeline.length / 2)];
    hour.replaceChildren(...timeline.map((t) => new Option(fullTime(t), t, t === state.archiveHour, t === state.archiveHour)));
  }
  updateSelectionLabels();
  const rows = buildRows(changes, selected, state.archiveHour);
  const axis = changes ? [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0] : timeline;
  const visible = rows.filter((s) => !state.hidden.has(s.id));
  const lineRows = visible.map((r) => ({
    ...r,
    points: r.kind === "station" ? r.points : axis.map((x) => ({ x, y: r.points.find((p) => p.x === x)?.y ?? null })),
  }));
  point.max = String(Math.max(0, axis.length - 1));
  point.disabled = axis.length === 0;
  const at = axis[Number(point.value)] ?? axis[0];
  $("point-label").textContent = changes ? "Lead time" : "Local time";
  $("at").textContent = at === undefined ? "—" : changes ? (at === 0 ? "Result" : at + "d out") : fullTime(at);
  point.setAttribute("aria-valuetext", $("at").textContent);
  $("chart-note").textContent = state.data.captures
    ? "Saved checks reuse the same forecast when nothing changed. Check time is not model publication time."
    : state.data.runAt
      ? "Initialized " + state.data.runAt.slice(0, 16).replace("T", " ") + " UTC. This is not the publication time."
      : changes
        ? "Forecasts for one hour, from 10 days out to the result."
        : past()
          ? "Archived forecasts and available references, in local time."
          : "Latest weather forecasts in local time. Model lines can overlap.";
  if (rebuild) {
    $("sources").replaceChildren(
      ...rows.map((s) => {
        const base = s.id.replace(/-global$/, "");
        const b = cell("button", (shortNames[base] ?? s.label) + (s.id.endsWith("-global") ? " (global)" : ""));
        b.type = "button";
        b.title = s.label;
        b.dataset.source = s.id;
        b.setAttribute("aria-label", s.label);
        const dot = cell("span", "");
        dot.className = "dot";
        dot.style.setProperty("--series", s.color);
        b.prepend(dot);
        b.setAttribute("aria-pressed", String(!state.hidden.has(s.id)));
        b.addEventListener("click", () => {
          if (state.hidden.has(s.id)) state.hidden.delete(s.id);
          else state.hidden.add(s.id);
          b.setAttribute("aria-pressed", String(!state.hidden.has(s.id)));
          render(false);
        });
        return b;
      }),
    );
  }
  plot($("chart"), lineRows, {
    axis,
    selection: at,
    formatX: changes ? (x) => (x === 0 ? "Result" : x + "d") : shortTime,
    reverse: changes,
    formatY: (x) => show(x),
    title: "Forecast comparison for " + state.place.name + ". Exact values follow in the table.",
    yFloor: state.data.metric === "temperature_2m" ? -Infinity : 0,
  });
  for (const b of $("sources").children) {
    const row = rows.find((s) => s.id === b.dataset.source);
    const reading = row?.points.find((p) => p.x === at);
    const graphic = weatherIcon(reading?.weather, $("units").value, recapStyle);
    b.querySelector(".weather-recap")?.remove();
    b.querySelector(".source-bearing")?.remove();
    b.title = row?.label ?? "";
    if (graphic) {
      const description = graphic.getAttribute("aria-label");
      b.title += " · " + description;
      b.setAttribute("aria-description", description);
      graphic.setAttribute("aria-hidden", "true");
      b.append(graphic);
    } else b.removeAttribute("aria-description");
    const bearing =
      state.data.metric === "wind_speed_10m" && reading?.weather?.windKmh > 0 ? windFrom(reading.weather.windFromDegrees) : "";
    if (bearing) {
      const mark = cell("span", bearing);
      mark.className = "source-bearing";
      mark.setAttribute("aria-hidden", "true");
      b.append(mark);
    }
  }
  renderTable(rows, at, changes);
  summary(visible, at, changes);
  renderScene(visible, at, changes);
  setEnvironmentHour(changes ? state.archiveHour : at);
  setPersonalWeatherHour(changes ? state.archiveHour : at);
  updateRecordsHour(changes ? state.archiveHour : at);
  if (changes && rebuild) requestLongLead(state.archiveHour);
  const notices = $("notices");
  notices.replaceChildren(...state.data.notices.map((n) => cell("li", n)));
  notices.hidden = !state.data.notices.length;
}

function summary(rows, at, changes) {
  const values = rows
    .filter((row) => !["station", "reanalysis"].includes(row.kind))
    .map((row) => row.points.find((p) => p.x === at)?.y)
    .filter((value) => value !== null && value !== undefined);
  const stats = $("quick-stats");
  stats.replaceChildren();
  function add(label, value) {
    const part = cell("span", label);
    part.append(cell("strong", value));
    stats.append(part);
  }
  if (values.length) {
    const low = show(Math.min(...values)),
      high = show(Math.max(...values));
    add("Forecasts", low === high ? low : low + " to " + high);
  }
  if (state.data.metric === "wind_speed_10m") {
    const gusts = rows
      .map((row) => row.points.find((p) => p.x === at)?.weather?.gustKmh)
      .filter((value) => Number.isFinite(value) && value > 0);
    if (gusts.length) add("Gusts up to", show(Math.max(...gusts)));
  }
  const measured = rows.find((r) => r.kind === "station")?.points.find((p) => (changes ? p.x === 0 : Math.abs(p.x - at) < 1800000));
  const ref = rows.find((r) => r.kind === "reanalysis")?.points.find((p) => p.x === (changes ? 0 : at));
  if (measured?.y != null) add("Airport reading", show(measured.y));
  else if (ref?.y != null) add("ERA5 estimate", show(ref.y));
  if (changes && at === 0 && measured?.y == null && ref?.y == null) add("Result", "Not available");
}
