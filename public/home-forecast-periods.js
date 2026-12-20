import { hasWeatherReading } from "./home-weather-preview.js";

/** Subdaily columns are local times within the selected day, not a second date carousel. */
const make = (tag) => document.createElement(tag);
/** Preview header hover/focus; committing a cell selects its entire date or time column. */
export function mountColumnHighlight(headers, chart, selectDate) {
  const selector = "li[data-date], [data-forecast-column]";
  const key = (node) => node?.dataset.date ?? node?.dataset.forecastColumn;
  const header = (element) => {
    const match = element instanceof Element && element.closest(selector);
    return match && headers.contains(match) ? match : null;
  };
  let hovered, focused, selectedTime;
  function sync() {
    const ribbon = chart.firstElementChild;
    const dates = ribbon?.dataset.forecastColumns?.split(" ") ?? [];
    if (!ribbon) return;
    if (!dates.includes(selectedTime)) selectedTime = undefined;
    const selected = ribbon.dataset.selectedColumn ?? selectedTime;
    const preview = hovered ?? focused;
    for (const [state, value] of [
      ["selected", selected],
      ["hover", preview === selected ? undefined : preview],
    ]) {
      const mark = ribbon.querySelector(".revision-column-" + state);
      if (!mark) continue;
      const index = dates.indexOf(value);
      mark.hidden = index < 0;
      if (index >= 0) {
        mark.style.left = (100 * index) / dates.length + "%";
        mark.style.width = 100 / dates.length + "%";
      }
    }
    if (!selectDate) for (const item of headers.children) item.toggleAttribute("data-selected-column", key(item) === selected);
  }
  headers.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    hovered = key(header(event.target));
    sync();
  });
  headers.addEventListener("pointerout", (event) => {
    if (event.pointerType === "touch") return;
    hovered = key(header(event.relatedTarget));
    sync();
  });
  headers.addEventListener("focusin", (event) => {
    focused = event.target.matches(":focus-visible") ? key(header(event.target)) : undefined;
    sync();
  });
  headers.addEventListener("focusout", () => {
    focused = undefined;
    sync();
  });
  chart.addEventListener("click", (event) => {
    const cell = event.target.closest?.("button[data-history-cell]");
    if (!cell || !chart.contains(cell)) return;
    if (selectDate) selectDate(key(cell));
    else {
      selectedTime = key(cell);
      sync();
    }
  });
  return sync;
}

export function periodGrid({ periodView, periodHours, periodChart, timezone, detail }) {
  const syncHighlight = mountColumnHighlight(periodHours, periodChart);
  function periodTime(instant) {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone(),
      hour: "numeric",
      minute: "2-digit",
    })
      .format(new Date(instant))
      .replace(":00", "");
  }
  function render(data, horizon, mode, paint) {
    const { anchors, ends, asOf, actuals, forecasts, latest, source, date, today } = data;
    const includeLatest = date >= today;
    const bands = new Map(anchors.map((anchor) => [anchor, new Map()]));
    for (const row of [{ lead: 0, days: actuals }, { lead: -1, days: latest }, ...forecasts])
      for (const day of row.days) bands.get(day.date)?.set(row.lead, day);
    const columns = anchors.map((instant, i) => ({ date: instant, clock: periodTime(instant), ends: Date.parse(ends[i]) }));
    const counts = new Map();
    for (const { clock } of columns) counts.set(clock, 1 + (counts.get(clock) ?? 0));
    for (const col of columns) {
      if (counts.get(col.clock) > 1) {
        const offset = new Intl.DateTimeFormat("en-US", { timeZone: timezone(), timeZoneName: "short" })
          .formatToParts(new Date(col.date))
          .find((part) => part.type === "timeZoneName");
        if (offset) col.clock += " " + offset.value;
      }
    }
    periodView.style.setProperty("--period-columns", anchors.length);
    const heads = columns.map((col) => {
      const el = make("span");
      el.textContent = col.clock;
      el.dataset.forecastColumn = col.date;
      return el;
    });
    periodHours.replaceChildren(...heads);
    periodView.style.setProperty("--history-rows", horizon + (includeLatest ? 2 : 1));
    if (columns.length)
      paint(
        periodChart,
        {
          stack: columns,
          selected: date,
          today,
          period: data.size,
          horizon,
          includeLatest,
          forecastSource: data.forecastSource,
          hourlyByLead: new Map([[0, data.actualHours], [-1, data.latestHours], ...forecasts.map((row) => [row.lead, row.hourly])]),
          asOf: Date.parse(asOf),
        },
        bands,
        source,
        mode,
      );
    syncHighlight();
    detail.textContent = data.archiveUnavailable ? "Forecast archive unavailable." : "";
  }
  return render;
}

export function bindPeriodOptions(panel, change) {
  for (const key of ["period", "horizon"])
    for (const option of panel.querySelectorAll("[data-" + key + "]"))
      option.addEventListener("click", () => change(key, Number(option.dataset[key])));
}

export function markPeriodOptions(panel, period, horizon) {
  for (const key of ["period", "horizon"])
    for (const option of panel.querySelectorAll("[data-" + key + "]"))
      option.setAttribute("aria-pressed", String(Number(option.dataset[key]) === (key === "period" ? period : horizon)));
}

export function periodCellPreview(day, date, clock, lead, source, period) {
  const label =
    lead < 0
      ? "Latest forecast"
      : lead > 0
        ? lead + (lead === 1 ? " day before" : " days before")
        : day?.kind === "estimate"
          ? "Historical estimate"
          : "Actual";
  return {
    day,
    date,
    label: clock + " · " + label,
    source: lead > 0 ? source : day?.source,
    missing: hasWeatherReading(day) ? "" : lead < 0 ? "No current forecast" : lead ? "No archived forecast" : "No reading",
    temperatureOnly: period === 1,
  };
}
