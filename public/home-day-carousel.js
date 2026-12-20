/** Native horizontal scroll, keyed day tiles, and bounded on-demand archive chunks. */
import { repaintWeatherPreview } from "./home-weather-preview.js";
import { dateText } from "./same-date-weather.js";
import { renderHomeDayTile } from "./home-day-tile.js";

const floor = "1940-01-01";
const chunkSize = 8;
const slots = 8;
const maxForecastLead = 10;
const dateShift = (date, days) => {
  const instant = new Date(date + "T12:00:00Z");
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
};

export function isCalendarWeekend(date) {
  const weekday = new Date(date + "T12:00:00Z").getUTCDay();
  return weekday === 0 || weekday === 6;
}

export function mountHomeDayCarousel({ read, showHistory, showDay, previewDate }) {
  const $ = (id) => document.getElementById(id);
  const track = $("home-day-track");
  const strip = $("home-days");
  const older = $("home-week-older");
  const newer = $("home-week-newer");
  const jumpToday = $("home-week-today");
  const quickToday = $("home-today");
  const status = $("home-week-status");
  const jump = $("home-week-jump");
  const calendar = $("home-week-calendar");
  const input = $("home-week-date");
  const viewport = () => {
    const tile = strip.firstElementChild;
    // Use layout width, not the projected bounds while the card is turning.
    const width = (tile && Number.parseFloat(getComputedStyle(tile).width)) || track.clientWidth || 1;
    return { width, capacity: Math.max(1, Math.round(track.clientWidth / width)), index: Math.round(track.scrollLeft / width) };
  };
  const entries = new Map();
  const nodes = new Map();
  const requested = new Map();
  let today,
    yesterday,
    start,
    end,
    active,
    selected,
    frame,
    timer,
    viewPaused = false,
    revision = 0;
  const behavior = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  function moveScroll(left, mode) {
    if (mode === "instant") track.classList.add("is-restoring");
    track.scrollTo({ left, behavior: mode });
    if (mode === "instant") track.classList.remove("is-restoring");
  }
  function buttonFor(date) {
    return nodes.get(date)?.el.firstElementChild;
  }
  function tileItem(date) {
    if (!entries.has(date)) entries.set(date, { date, kind: "loading" });
    return entries.get(date);
  }
  function makeTile(date) {
    const item = tileItem(date);
    const el = renderHomeDayTile(
      item,
      {
        today,
        yesterday,
        preview: () => previewDate?.(item, today),
        open() {
          if (date === selected) return;
          choose(date);
          updateStatus();
        },
      },
      date < today,
    );
    el.dataset.date = date;
    el.toggleAttribute("data-weekend", isCalendarWeekend(date));
    return { item, el };
  }
  function replaceTile(date, item) {
    entries.set(date, item);
    const before = nodes.get(date);
    if (!before || item === before.item) return;
    const focused = document.activeElement === before.el.firstElementChild;
    const after = makeTile(date);
    // Keep the existing scroll-snap target when observations arrive.
    repaintWeatherPreview(before.el, () => before.el.replaceChildren(...after.el.childNodes));
    if (after.el.dataset.past) before.el.dataset.past = after.el.dataset.past;
    else delete before.el.dataset.past;
    nodes.set(date, { item, el: before.el });
    const button = buttonFor(date);
    if (focused) button.focus({ preventScroll: true });
  }
  function insert(first, last, before = false) {
    const fragment = document.createDocumentFragment();
    let count = 0;
    for (let date = first; date <= last; date = dateShift(date, 1)) {
      if (nodes.has(date)) continue;
      const entry = makeTile(date);
      fragment.append(entry.el);
      nodes.set(date, entry);
      count++;
    }
    if (before && count) {
      const { width } = viewport();
      const left = track.scrollLeft;
      const retained = strip.firstElementChild?.getBoundingClientRect().left;
      track.classList.add("is-restoring");
      strip.prepend(fragment);
      const anchor = strip.children[count]?.getBoundingClientRect().left;
      // Retain the overlapping date's real offset, including fractional CSS widths.
      track.scrollTo({ left: left + (anchor == null || retained == null ? count * width : anchor - retained), behavior: "instant" });
      track.classList.remove("is-restoring");
    } else {
      const left = track.scrollLeft;
      track.classList.add("is-restoring");
      strip.append(fragment);
      track.scrollTo({ left, behavior: "instant" });
      track.classList.remove("is-restoring");
    }
  }
  function requestDates(last) {
    if (!last || requested.has(last)) return;
    const count = Math.min(chunkSize, 1 + Math.round((Date.parse(last) - Date.parse(floor)) / 86_400_000));
    if (count <= 0) return;
    const req = new AbortController();
    const stamp = revision;
    requested.set(last, req);
    void read(last, count, req.signal)
      .then(({ days }) => {
        if (stamp !== revision || req.signal.aborted) return;
        const byDate = new Map(days.map((day) => [day.date, day]));
        for (let i = 0; i < count; i++) {
          const date = dateShift(last, i + 1 - count);
          replaceTile(date, byDate.get(date) ?? { date, kind: "missing" });
        }
        updateStatus();
      })
      .catch(() => {
        if (stamp !== revision || req.signal.aborted) return;
        for (let i = 0; i < count; i++) {
          const date = dateShift(last, i + 1 - count);
          if (entries.get(date)?.kind === "loading") replaceTile(date, { date, kind: "missing" });
        }
        requested.delete(last);
        updateStatus();
      });
  }
  function choose(date) {
    if (date === selected) return;
    selected = date;
  }
  function updateStatus(settled = false) {
    if (viewPaused || !today || !strip.children.length || !track.clientWidth) return;
    const { index, capacity, width } = viewport();
    const left = strip.children[index]?.dataset.date;
    if (!left) return;
    active = left;
    const tiles = Array.from(strip.children);
    tiles.forEach((node, i) => {
      node.firstElementChild.tabIndex = i >= index && i < index + capacity ? 0 : -1;
    });
    const visible = tiles.slice(index, index + capacity).map((node) => entries.get(node.dataset.date));
    if (settled && !visible.some((day) => day.date === selected)) choose(selected > visible.at(-1).date ? visible.at(-1).date : left);
    for (const node of tiles) {
      const value = String(node.dataset.date === selected);
      if (node.firstElementChild.getAttribute("aria-pressed") !== value) node.firstElementChild.setAttribute("aria-pressed", value);
    }
    if (selected) showDay(tileItem(selected), today);
    const past = visible.filter((day) => day?.date < today);
    const observed = past.some((day) => day.kind === "station");
    const estimated = past.some((day) => day.kind === "estimate");
    status.textContent = observed
      ? estimated
        ? "Station readings & estimates"
        : past.length === 1
          ? "Yesterday · " + past[0].source
          : "Station readings"
      : estimated
        ? "Historical estimates"
        : past.some((day) => day.kind === "loading")
          ? "Loading past weather…"
          : past.length
            ? "No past readings"
            : "";
    older.disabled = left <= floor;
    newer.disabled = index >= Math.max(0, strip.children.length - capacity);
    jumpToday.hidden = left >= yesterday && selected === today;
    if (quickToday) quickToday.hidden = selected === today;
    const format = dateText(left, { month: "short", day: "numeric", year: "numeric" });
    jump.setAttribute("aria-label", left < yesterday ? "Jump to date, currently starting " + format : "Jump to date");
    const from = Math.max(0, index - 1);
    const lookAhead = Math.max(1, Math.min(3, 7 - capacity));
    const stack = tiles
      .slice(from, index + capacity + lookAhead)
      .map((node) => entries.get(node.dataset.date) ?? { date: node.dataset.date });
    const geometry = {
      stack,
      width,
      offset: from * width,
      end: capacity < 7 ? stack.at(-1)?.date : visible.at(-1)?.date,
      today,
      selected,
      visible: visible.map((day) => day.date),
    };
    // Geometry stays on the same native scroll surface. Debounce only the remote read.
    showHistory(geometry);
  }
  function requestVisiblePast() {
    const { index, capacity } = viewport();
    const latest = [...strip.children]
      .slice(index, index + capacity)
      .map((tile) => tile.dataset.date)
      .filter((date) => date < today && entries.get(date)?.kind === "loading")
      .at(-1);
    if (latest) requestDates(latest);
  }
  function ensureEarlier() {
    if (start <= floor) return;
    const last = dateShift(start, -1);
    const first = [floor, dateShift(last, 1 - chunkSize)].sort().at(-1);
    insert(first, last, true);
    start = first;
    requestDates(last);
  }
  function shift(step) {
    let { index } = viewport();
    const origin = strip.children[index]?.dataset.date;
    if (!origin) return;
    if (step < 0 && index < 2) ensureEarlier();
    if (step > 0) ensureLater();
    const desired = dateShift(origin, step);
    if (nodes.has(desired)) scrollToDate(desired, behavior());
  }
  function scrollToDate(date, mode) {
    const index = Array.from(strip.children).findIndex((node) => node.dataset.date === date);
    if (index >= 0) moveScroll(index * viewport().width, mode);
    updateStatus();
  }
  function refill(first) {
    start = [floor, dateShift(first, -chunkSize)].sort().at(-1);
    const last = dateShift(first, slots - 1);
    // Keep the current run connected for nearby jumps. For distant past dates,
    // the visible window starts at the requested day rather than creating years of unseen DOM.
    const fillThrough = last >= dateShift(yesterday, -2) ? end : last;
    nodes.clear();
    strip.replaceChildren();
    insert(start, fillThrough);
    const latestPast = [yesterday, fillThrough].sort()[0];
    for (let at = latestPast; at >= start; at = dateShift(at, -chunkSize)) requestDates(at);
    scrollToDate(first, "instant");
  }
  function ensureLater() {
    const currentEnd = strip.lastElementChild?.dataset.date;
    if (!currentEnd || currentEnd >= end) return;
    const next = dateShift(currentEnd, 1);
    const last = [end, dateShift(currentEnd, chunkSize)].sort()[0];
    insert(next, last);
    if (next <= yesterday) requestDates([last, yesterday].sort()[0]);
  }
  older.addEventListener("click", () => shift(-1));
  newer.addEventListener("click", () => shift(1));
  function returnToday(focus = false) {
    choose(today);
    if (nodes.has(yesterday)) scrollToDate(yesterday, behavior());
    else refill(yesterday);
    if (focus) buttonFor(today)?.focus({ preventScroll: true });
  }
  jumpToday.addEventListener("click", () => returnToday());
  quickToday?.addEventListener("click", () => returnToday(true));
  jump.addEventListener("click", () => {
    input.max = yesterday;
    input.value = selected < today ? selected : yesterday;
    calendar.showModal();
    input.focus();
  });
  calendar.querySelector("[data-close]").addEventListener("click", () => calendar.close());
  input.addEventListener("change", () => {
    if (!input.value || !input.validity.valid || !/^\d{4}-\d{2}-\d{2}$/.test(input.value)) return;
    calendar.close();
    const choice = input.value;
    choose(choice);
    if (nodes.has(choice) && strip.lastElementChild.dataset.date >= dateShift(choice, viewport().capacity - 1))
      scrollToDate(choice, "instant");
    else refill(choice);
  });
  track.addEventListener(
    "scroll",
    () => {
      if (viewPaused) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => updateStatus());
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { index, capacity } = viewport();
        if (index < 2) ensureEarlier();
        if (index + capacity >= strip.children.length - 1) ensureLater();
        requestVisiblePast();
        updateStatus(true);
      }, 100);
    },
    { passive: true },
  );
  let lastWidth = track.clientWidth;
  new ResizeObserver(() => {
    if (viewPaused || !track.clientWidth || track.clientWidth === lastWidth) return;
    lastWidth = track.clientWidth;
    if (active) scrollToDate(active, "instant");
  }).observe(track);
  return {
    pauseView() {
      viewPaused = true;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    },
    resumeView() {
      if (!viewPaused) return;
      viewPaused = false;
      lastWidth = track.clientWidth;
      if (active) scrollToDate(active, "instant");
      else updateStatus();
    },
    reset(date) {
      revision++;
      today = date;
      yesterday = dateShift(date, -1);
      end = dateShift(date, 6); // Keep a short skeleton until the source states its actual coverage.
      clearTimeout(timer);
      active = null;
      selected = date;
      for (const req of requested.values()) req.abort();
      requested.clear();
      entries.clear();
      refill(yesterday);
    },
    invalidateForecast() {
      for (const date of entries.keys()) if (date >= today) replaceTile(date, { date, kind: "loading" });
      updateStatus();
    },
    reloadPast() {
      revision++;
      for (const task of requested.values()) task.abort();
      requested.clear();
      for (const date of entries.keys()) if (date < today) replaceTile(date, { date, kind: "loading" });
      updateStatus();
      requestVisiblePast();
    },
    restoreDate(date, from) {
      if (!today || date < floor || date > end) return false;
      const first = from ?? yesterday;
      const distance = (Date.parse(date) - Date.parse(first)) / 86_400_000;
      const anchor = first >= floor && distance >= 0 && distance < viewport().capacity ? first : date;
      choose(date);
      if (nodes.has(anchor) && nodes.has(date)) scrollToDate(anchor, "instant");
      else refill(anchor);
      return true;
    },
    entry(date) { return entries.get(date); },
    selectFromHistory(date) {
      if (!nodes.has(date)) return;
      choose(date);
      updateStatus();
    },
    reveal(date) {
      if (!today || date < today || date > end) return false;
      choose(date);
      if (nodes.has(date)) scrollToDate(date, "instant");
      else refill(date);
      buttonFor(date)?.focus({ preventScroll: true });
      track.scrollIntoView({ block: "nearest", inline: "nearest" });
      return true;
    },
    refresh: () => updateStatus(),
    forecast(days, source = "Open-Meteo") {
      const lastAllowed = dateShift(today, maxForecastLead);
      const usable = days.filter(
        (day) => day.date >= today && day.date <= lastAllowed && (Number.isFinite(day.high) || Number.isFinite(day.low) || day.condition),
      );
      if (usable.length) {
        const previousEnd = end;
        end = usable
          .map((day) => day.date)
          .sort()
          .at(-1);
        if (end > previousEnd && strip.lastElementChild?.dataset.date === previousEnd) insert(dateShift(previousEnd, 1), end);
        if (end < previousEnd) {
          for (const [date, node] of nodes) {
            if (date <= end) continue;
            node.el.remove();
            nodes.delete(date);
            entries.delete(date);
          }
          if (selected > end) choose(end);
        }
      }
      for (const day of usable) {
        const forecastLead = Math.round((Date.parse(day.date) - Date.parse(today)) / 86_400_000);
        replaceTile(day.date, { ...day, forecastLead, source });
      }
      updateStatus();
    },
  };
}
