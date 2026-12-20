/** Forecast-grid columns indexed by calendar occurrence rather than by calendar date. */
import {
  bindWeatherPreview,
  dismissWeatherPreviewWithin,
  forecastCellMark,
  hasWeatherReading,
  weatherPreviewName,
} from "./home-weather-preview.js";
import { forecastVintageAge, forecastVintageOpacity } from "./forecast-grid.js";

const node = (tag, cls, text) => {
  const out = document.createElement(tag);
  if (cls) out.className = cls;
  if (text) out.textContent = text;
  return out;
};
const paths = {
  back: "M20 12H4m7-7-7 7 7 7",
  more: "M4 12h16m-6-6 6 6-6 6",
  add: "M12 5v14m-7-7h14",
  manage: "M5 5h14v14H5zM8 3v4m8-4v4M5 9h14m-11 4h8m-8 3h5",
};
function iconButton(name, label, click) {
  const b = node("button", "home-calendar-grid-tool");
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  b.append(svg);
  b.addEventListener("click", click);
  return b;
}
const localDate = (ms, timezone) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
const localHour = (ms, timezone) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: timezone }).format(ms);
const formatDay = (date) =>
  new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(
    Date.parse(date + "T12:00:00Z"),
  );
const clock = (time, timezone) =>
  new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(time);
const placeKey = ({ latitude, longitude, timezone }) => latitude + "/" + longitude + "/" + timezone;
const MAX_COLUMNS = 20,
  MAX_LEAD = 10;
const isNumber = Number.isFinite;

export function upcomingGridEvents(events, now) {
  const seen = new Set();
  return (Array.isArray(events) ? events : [])
    .flatMap((event) => {
      const place = event?.place;
      const instant = typeof event?.startsAt === "string" ? Date.parse(event.startsAt) : NaN;
      if (
        !isNumber(instant) ||
        instant < now ||
        typeof event.id !== "string" ||
        typeof event.title !== "string" ||
        !isNumber(place?.latitude) ||
        Math.abs(place.latitude) > 90 ||
        !isNumber(place?.longitude) ||
        Math.abs(place.longitude) > 180 ||
        typeof place?.timezone !== "string"
      )
        return [];
      const key = event.id + "/" + event.startsAt;
      if (seen.has(key)) return [];
      let date, slot, label;
      try {
        date = localDate(instant, place.timezone);
        slot = localHour(instant, place.timezone);
        label = clock(instant, place.timezone);
      } catch {
        return [];
      }
      seen.add(key);
      return [{ key, event, date, slot, instant, label, today: localDate(now, place.timezone) }];
    })
    .sort((a, b) => a.instant - b.instant || a.key.localeCompare(b.key));
}

function slotKey(time, timezone) {
  if (typeof time !== "string") return null;
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(time)) {
    const instant = Date.parse(time);
    return isNumber(instant) ? localDate(instant, timezone) + "T" + localHour(instant, timezone) : null;
  }
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(time) ? time.slice(0, 13) : null;
}
function clockForSlot(slot) {
  const stamp = Date.parse("2000-01-01T" + slot + ":00:00Z");
  return clock(stamp, "UTC");
}
function forecastHours(day) {
  return Array.isArray(day?.hourly) ? day.hourly : undefined;
}
const number = (value) => (isNumber(value) ? value : null);

export function eventWeatherCard(column, current, history) {
  const { event, date, slot } = column;
  const zone = event.place.timezone;
  const target = date + "T" + slot;
  const forecastForDate = current?.days?.find((day) => day.date === date);
  const dates = (current?.days ?? [])
    .map((day) => day?.date)
    .filter((day) => typeof day === "string")
    .sort();
  const beyond = dates.length > 0 && date > dates.at(-1);
  const matching = (current?.hours ?? []).filter((sample) => slotKey(sample?.time, zone) === target);
  const exactInstant = matching.find(
    (sample) =>
      /(?:Z|[+-]\d{2}:\d{2})$/.test(sample.time) &&
      Date.parse(sample.time) <= column.instant &&
      column.instant - Date.parse(sample.time) < 3_600_000,
  );
  // A repeated local hour cannot be pinned to a particular instant when the upstream dropped offsets.
  const sample = exactInstant ?? (matching.length === 1 ? matching[0] : null);
  const hourly = sample
    ? {
        temperature: number(sample.temperature),
        condition: sample.condition,
        windKmh: number(sample.windKmh),
        gustKmh: number(sample.gustKmh),
        rainMm: number(sample.rainMm),
        snowfallCm: number(sample.snowfallCm),
        precipitationMm: number(sample.precipitationMm),
        hourly: forecastHours(forecastForDate),
        source: current.source,
      }
    : null;
  const latest = hasWeatherReading(hourly)
    ? hourly
    : hasWeatherReading(forecastForDate)
      ? { ...forecastForDate, daily: true, source: forecastForDate.source ?? current.source }
      : null;
  const rows = new Map();
  const localDay = Date.parse(date + "T12:00:00Z");
  const offsetClock = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" });
  const offset = (utc) => offsetClock.formatToParts(utc).find((part) => part.type === "timeZoneName")?.value;
  const ordinary = offset(localDay - 12 * 3_600_000) === offset(localDay + 18 * 3_600_000);
  for (const row of history?.forecasts ?? []) {
    if (!Number.isInteger(row.lead) || row.lead < 1 || row.lead > MAX_LEAD) continue;
    const day = row.days?.find((value) => value.date === date);
    // Archived grid data is indexed by local elapsed hour. Use wall-clock indexing only on an ordinary 24-hour day.
    const values = ordinary && day?.hourly?.length === 24 ? day.hourly[Number(slot)] : undefined;
    if (!values?.some(isNumber)) {
      if (hasWeatherReading(day)) rows.set(row.lead, { ...day, daily: true, source: day.source ?? history.source });
      continue;
    }
    rows.set(row.lead, {
      temperature: number(values[0]),
      rainMm: number(values[1]),
      snowfallCm: number(values[2]),
      windKmh: number(values[3]),
      hourly: day.hourly,
      source: day.source ?? history.source,
    });
  }
  return { latest, rows, beyond, slotLabel: clockForSlot(slot), stale: current?.stale === true };
}

function weatherCell(column, card, lead) {
  const latest = lead < 0;
  const reading = latest ? card?.latest : card?.rows.get(lead);
  const status = card?.beyond ? "Outside the forecast window" : latest ? "No forecast for this hour" : "No saved forecast for this hour";
  const label =
    (reading?.daily ? "Daily" : (card?.slotLabel ?? clockForSlot(column.slot))) +
    " · " +
    (latest ? (card?.stale ? "Saved forecast" : "Latest forecast") : lead + (lead === 1 ? " day before" : " days before"));
  const model = {
    day: reading,
    date: column.date,
    label,
    source: reading?.source,
    missing: hasWeatherReading(reading) ? "" : status,
    temperatureOnly: !reading?.daily,
    showHourly: !!reading?.hourly?.length,
    hourly: reading?.hourly,
  };
  const cell = node("button", "revision-ordinary-cell");
  cell.type = "button";
  cell.dataset.historyCell = "event/" + column.key + "/" + lead;
  cell.dataset.calendarForecast = String(lead);
  cell.setAttribute("aria-label", column.event.title + " · " + weatherPreviewName(model));
  if (latest && reading) cell.classList.add("revision-latest");
  if (lead > 0 && reading)
    cell.style.setProperty("--forecast-opacity", forecastVintageOpacity(forecastVintageAge(column.date, column.today, lead)));
  cell.append(forecastCellMark(reading));
  if (reading?.daily) {
    cell.dataset.calendarDaily = "";
    cell.append(node("small", "home-calendar-grid-daily", "Daily"));
  }
  if (latest && !hasWeatherReading(reading))
    cell.append(node("small", "home-calendar-grid-unavailable", card?.beyond ? "Beyond forecast" : "Unavailable"));
  bindWeatherPreview(cell, model);
  return cell;
}

async function limited(values, signal, task) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, values.length) }, async () => {
      while (!signal.aborted && next < values.length) {
        const current = values[next++];
        try {
          await task(current);
        } catch {
          /* A missing provider result is rendered as unavailable. */
        }
      }
    }),
  );
}

export function mountUpcomingCalendarGrid({ root, read, fetchForecast, fetchHistory, show, add, manage, onClose }) {
  root.classList.add("home-calendar-grid", "home-week", "history-visible");
  root.dataset.historyView = "cells";
  const header = node("div", "home-calendar-grid-header");
  const title = node("h2", "", "Upcoming");
  const tools = node("div", "home-calendar-grid-tools");
  if (typeof manage === "function") tools.append(iconButton("manage", "Manage events", manage));
  if (typeof add === "function") tools.append(iconButton("add", "New event", add));
  let visibleLimit = MAX_COLUMNS;
  const more = iconButton("more", "Show more events", () => { visibleLimit += MAX_COLUMNS; void refresh(); });
  more.hidden = true;
  tools.append(more);
  const back = iconButton("back", "Return to forecast", () => {
    close();
    onClose?.();
  });
  header.append(back, title, tools);
  const status = node("p", "home-history-readout");
  status.setAttribute("role", "status");
  const scroller = node("div", "home-calendar-grid-scroll");
  scroller.setAttribute("tabindex", "0");
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-label", "Upcoming events and weather");
  const grid = node("div", "home-calendar-grid-track revision-hits");
  scroller.append(grid);
  root.replaceChildren(header, status, scroller);
  let request;
  const draw = (columns, cards) => {
    const left = scroller.scrollLeft;
    const active = document.activeElement?.dataset.historyCell;
    dismissWeatherPreviewWithin(grid);
    const leads = [...new Set(columns.flatMap((column) => [...(cards.get(column.key)?.rows.keys() ?? [])]))].sort((a, b) => a - b);
    grid.style.setProperty("--calendar-columns", String(columns.length));
    grid.style.setProperty("--calendar-rows", String(leads.length + 1));
    const label = (text) => node("span", "home-calendar-grid-label", text);
    const strip = [label("")];
    for (const column of columns) {
      const b = node("button", "home-calendar-grid-event");
      b.type = "button";
      b.dataset.calendarOccurrence = column.key;
      b.setAttribute("aria-label", "Open " + column.event.title + ", " + formatDay(column.date) + ", " + column.label);
      b.append(node("strong", "", column.event.title), node("span", "", formatDay(column.date) + " · " + column.label));
      if (column.event.place.name) b.append(node("small", "", column.event.place.name));
      b.addEventListener("click", () => show?.(column.event));
      strip.push(b);
    }
    for (const lead of [-1, ...leads]) {
      strip.push(label(lead < 0 ? "Latest" : lead + "d"));
      for (const column of columns) strip.push(weatherCell(column, cards.get(column.key), lead));
    }
    grid.replaceChildren(...strip);
    scroller.scrollLeft = left;
    if (active) [...grid.children].find((el) => el.dataset.historyCell === active)?.focus({ preventScroll: true });
  };
  async function refresh({ focus = false } = {}) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    scroller.hidden = true;
    more.hidden = true;
    status.textContent = "Reading upcoming events…";
    try {
      const data = await read(signal);
      if (signal.aborted) return false;
      const all = upcomingGridEvents(data?.events, Date.now());
      if (!all.length) {
        status.textContent = "No upcoming events.";
        grid.replaceChildren();
        if (focus) back.focus({ preventScroll: true });
        return true;
      }
      const columns = all.slice(0, visibleLimit),
        cards = new Map();
      const stacks = new Map();
      for (const column of columns) stacks.set(placeKey(column.event.place), column.event.place);
      status.textContent = "Checking event forecasts…";
      await limited([...stacks], signal, async ([key, place]) => {
        stacks.set(key, await fetchForecast(place, signal));
      });
      if (signal.aborted) return false;
      const perPlace = new Map();
      for (const column of columns) {
        const forecast = stacks.get(placeKey(column.event.place));
        const card = eventWeatherCard(column, forecast);
        cards.set(column.key, card);
        if (fetchHistory && !card.beyond && card.latest) {
          const key = placeKey(column.event.place) + "/" + column.date;
          const list = perPlace.get(key) ?? [];
          list.push(column);
          perPlace.set(key, list);
        }
      }
      scroller.hidden = false;
      draw(columns, cards);
      more.hidden = all.length <= visibleLimit;
      status.textContent = "";
      if (focus) back.focus({ preventScroll: true });
      await limited([...perPlace.values()], signal, async (group) => {
        const first = group[0];
        const historical = await fetchHistory(first.event.place, first.date, signal);
        if (signal.aborted) return;
        for (const column of group) cards.set(column.key, eventWeatherCard(column, stacks.get(placeKey(column.event.place)), historical));
      });
      if (!signal.aborted && [...cards.values()].some((card) => card.rows.size)) draw(columns, cards);
      return !signal.aborted;
    } catch {
      if (!signal.aborted) status.textContent = "Couldn’t load the calendar.";
      return false;
    }
  }
  function close() {
    request?.abort();
    dismissWeatherPreviewWithin(grid);
    root.hidden = true;
  }
  return {
    open() {
      root.hidden = false;
      visibleLimit = MAX_COLUMNS;
      return refresh({ focus: true });
    },
    close,
    refresh() {
      return root.hidden ? Promise.resolve(false) : refresh();
    },
  };
}
