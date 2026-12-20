/** At-a-glance conditions, comparable forecast revisions, and a data-backed weather-band replay. */
import { weatherIcon, weatherIconLabels } from "./weather-icon.js";
import { daysAgo, leadOpacity, linkedBand, revisionSlots, sparkRuns } from "./forecast-grid.js";
import { bandStrength, swath } from "./forecast-weather-art.js";
import { replayArt, replayFocus, replayInterval, replayRowHeight, sharedCloudHours, updateWeatherVignette } from "./forecast-replay-art.js";

const rowSize = 38,
  rowPlotWidth = 440,
  inset = 13;
const n = (tag, cls, value) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (value !== undefined) item.textContent = value;
  return item;
};
const s = (tag, attrs = {}) => {
  const item = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) item.setAttribute(k, String(v));
  return item;
};
const f = (value) => (Number.isFinite(value) ? Math.round(value * 1.8 + 32) + "°" : "—");
const percent = (value) => (Number.isFinite(value) ? Math.round(value) + "%" : "—");
const mph = (value) => Math.round(value * 0.621371);
const inches = (value) => (Number.isFinite(value) ? (value / 25.4).toFixed(2) + "″" : "—");
const longDay = (date) =>
  new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(date + "T12:00Z"),
  );
const shortDay = (date) => new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" }).format(new Date(date + "T12:00Z"));
const timestamp = (stamp, zone, time = true) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    month: "short",
    day: "numeric",
    ...(time ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(stamp));
const button = (label, fn, cls) => {
  const b = n("button", cls, label);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
const plotX = (index, horizon) => inset + (index / horizon) * (rowPlotWidth - 2 * inset);
function miniChart(slots, horizon, extent, observed = null) {
  const plot = s("svg", {
    viewBox: "0 0 " + rowPlotWidth + " " + rowSize,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
    class: "weather-mini",
  });
  const x = (i) => plotX(i, horizon),
    y = (v) => 6 + ((rowSize - 12) * (extent[1] - v)) / (extent[1] - extent[0]);
  const points = sparkRuns(slots, x, y);
  if (points) plot.append(s("path", { d: points, class: "weather-mini-line", "vector-effect": "non-scaling-stroke" }));
  slots.forEach((entry, i) => {
    if (Number.isFinite(entry?.value))
      plot.append(
        s("ellipse", {
          cx: x(i),
          cy: y(entry.value),
          rx: entry.live ? 4.3 : 3,
          ry: entry.live ? 4 : 2.5,
          class: entry.live ? "weather-latest-dot" : "weather-saved-dot",
        }),
      );
  });
  if (Number.isFinite(observed))
    plot.append(
      s("ellipse", {
        cx: x(horizon),
        cy: y(observed),
        rx: 5,
        ry: 4.5,
        class: "weather-observed-dot",
        "vector-effect": "non-scaling-stroke",
      }),
    );
  return plot;
}
function extentFor(values, min = 6) {
  const actual = values.filter(Number.isFinite),
    lo = Math.min(...actual),
    hi = Math.max(...actual);
  if (!actual.length) return [0, min];
  const mid = (lo + hi) / 2,
    span = Math.max(min, hi - lo) * 0.55;
  return [mid - span, mid + span];
}
function axis(horizon, today) {
  const header = n("div", "weather-grid-axis");
  header.append(n("span"), n("span", null, "Forecast date"), n("span", null, "Latest"));
  const ticks = n("div", "weather-grid-ticks");
  for (const idx of [0, Math.floor(horizon / 2), horizon]) {
    const date = new Date(Date.parse(today + "T12:00Z") - (horizon - idx) * 86_400_000);
    const dateLabel = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", month: "short", day: "numeric" }).format(date);
    const tick = n("span", null, idx === horizon ? "Now" : dateLabel);
    tick.style.left = (plotX(idx, horizon) / rowPlotWidth) * 100 + "%";
    ticks.append(tick);
  }
  header.append(ticks);
  return header;
}
function frameBands(entry, mode, horizon) {
  if (!entry?.frame) return [];
  const lead = Math.min(horizon, entry.index); // Last target day inside this revision's window.
  const collected = entry.frame.episodes ?? [];
  const selected = collected.filter((e) =>
    mode === "all" ? true : mode === "wet" ? ["wet", "thunder", "wind", "rain", "snow"].includes(e.kind) : e.kind === mode,
  );
  const primary = selected.filter(
    (e) => e.kind !== "wet" || !collected.some((r) => ["rain", "snow"].includes(r.kind) && r.start < e.end && r.end > e.start),
  );
  return primary
    .filter((e) => e.start < lead + 1)
    .map((e) => ({
      ...e,
      end: Math.min(e.end, lead + 1),
      clipped: e.clipped || e.end > lead + 1,
      visiblePeak: e.peakOffset < lead + 1,
      ...(["rain", "snow"].includes(e.kind)
        ? {
            rate: collected
              .filter((w) => w.kind === "wet" && w.start < e.end && w.end > e.start)
              .reduce((peak, w) => Math.max(peak ?? 0, w.peak), null),
          }
        : {}),
    }));
}
const sameFeature = (a, b) => !!a && !!b && a.kind === b.kind && linkedBand(a, b);
const shapeLabels = {
  wet: "Rain or snow",
  heat: "Heat",
  cold: "Cold",
  thunder: "Thunder forecast",
  wind: "Strong wind",
  cloud: "Cloud cover",
  sun: "Sun",
  rain: "Rain",
  snow: "Snow",
};
function episodeCaption(e, zone) {
  const length =
    e.end - e.start < 0.99 && e.clipped ? null : e.activeHours === e.hours ? e.hours + "h" : e.activeHours + "h above threshold";
  const peak =
    e.kind === "sun" || e.kind === "rain" || e.kind === "snow"
      ? null
      : e.kind === "cloud"
        ? Math.round(e.peak) + "% peak"
        : e.kind === "wet"
          ? inches(e.peak) + "/h"
          : e.kind === "wind"
            ? Math.round(e.peak * 0.621371) + " mph gust"
            : e.kind === "thunder"
              ? "thunder forecast"
              : f(e.peak) + (e.kind === "cold" ? " low" : " peak");
  const form = e.form === "repeated" ? "Repeated heat" : e.form.charAt(0).toUpperCase() + e.form.slice(1);
  return [
    shapeLabels[e.kind],
    form,
    "Starts " + timestamp(e.startedAt, zone),
    length,
    e.visiblePeak && peak ? peak + " at " + timestamp(e.peakAt, zone) : null,
    e.clipped ? "Window clipped" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
function renderHero(host, data, zone) {
  const current = data.hour?.current,
    estimate = data.estimate;
  const content = n("div", "weather-hero-content");
  const copy = n("div");
  copy.append(
    n("span", "weather-hero-kicker", "Right now"),
    n("strong", "weather-hero-temp", f(current?.temperature ?? estimate?.temperature)),
  );
  const source = current?.source ?? (estimate ? "Open-Meteo estimate" : null);
  const stamp = current?.observedAt ?? estimate?.at;
  copy.append(
    n("small", "weather-hero-source", source && stamp ? source + " · " + timestamp(stamp, zone) : "Current temperature unavailable"),
  );
  const sky = n("div", "weather-hero-sky");
  const icon = estimate && weatherIcon(estimate, "imperial");
  if (icon) sky.append(icon);
  const condition = weatherIconLabels[estimate?.condition];
  if (condition) sky.append(n("strong", null, condition));
  if (Number.isFinite(estimate?.apparentTemperature)) sky.append(n("small", null, "Feels like " + f(estimate.apparentTemperature)));
  if (Number.isFinite(estimate?.windKmh)) sky.append(n("small", null, "Wind " + mph(estimate.windKmh) + " mph"));
  if (current && estimate && (condition || Number.isFinite(estimate.apparentTemperature) || Number.isFinite(estimate.windKmh)))
    sky.append(n("small", "weather-modeled-sky", "Modeled conditions"));
  content.append(copy, sky);
  host.replaceChildren(content);
}

function recapLine(day) {
  const weather = day?.recap;
  return [
    weatherIconLabels[weather?.condition],
    Number.isFinite(day?.precipitationMm) && day.precipitationMm > 0 ? inches(day.precipitationMm) + " precip" : null,
    Number.isFinite(weather?.precipitationProbability) ? Math.round(weather.precipitationProbability) + "% peak chance" : null,
    Number.isFinite(weather?.gustKmh)
      ? mph(weather.gustKmh) + " mph gust"
      : Number.isFinite(weather?.windKmh)
        ? mph(weather.windKmh) + " mph wind"
        : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
function displayWeather(target, day) {
  const recap = day?.recap;
  const icon = recap && weatherIcon(recap, "imperial");
  target.replaceChildren();
  if (icon) icon.setAttribute("aria-hidden", "true");
  target.append(icon ?? n("span", "weather-recap-no-icon", day ? "·" : "—"));
}
function detailsDialog(zone, mode, day, entries) {
  const dialog = n("dialog", "weather-grid-detail"),
    heading = n("h3", null, day);
  dialog.setAttribute("aria-label", day + " saved forecasts");
  const close = button("Close", () => dialog.close(), "secondary");
  const body = n("ol");
  for (const entry of entries) {
    if (!entry) continue;
    const item = n("li");
    item.append(
      n("span", null, entry.live ? "Latest feed" : (entry.issued ? "Issued " : "Saved ") + timestamp(entry.stamp, zone)),
      n("strong", null, (mode === "wet" ? inches : mode === "cloud" ? percent : f)(entry.value)),
    );
    if (mode === "all" && entry.day) {
      const t = Number.isFinite(entry.day.high)
        ? f(entry.day.high) + (Number.isFinite(entry.day.low) ? " high / " + f(entry.day.low) + " low" : "")
        : null;
      const coverage = Number.isFinite(entry.day.recap?.meanCloudPercent)
        ? percent(entry.day.recap.meanCloudPercent) + " cloud cover"
        : null;
      const recap = [t, recapLine(entry.day), coverage].filter(Boolean).join(" · ");
      if (recap) item.append(n("small", "weather-dialog-recap", recap));
    }
    body.append(item);
  }
  if (!body.children.length) body.append(n("li", null, "No comparable forecast saved."));
  dialog.append(heading, body, close);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

function positionBand(wave, band, project, rows, issuedAt, scale) {
  const interval = replayInterval(band, project, rows, replayRowHeight(scale));
  if (!interval) return;
  wave.style.top = interval.top + "px";
  wave.style.height = interval.height + "px";
  const fade = leadOpacity((Date.parse(band.startedAt) - Date.parse(issuedAt)) / 86_400_000);
  wave.style.setProperty("--band-strength", (0.42 + bandStrength(band) * 0.58) * (0.72 + 0.28 * fade));
  wave.style.setProperty("--paint-span", 65 + 35 * bandStrength(band) + "%");
  if (wave.dataset.weather !== band.kind) wave.replaceChildren(replayArt(band.kind));
  wave.dataset.weather = band.kind;
}
function drawHistory(host, data, zone, loadPeriods) {
  const week = data.week,
    hour = data.hour;
  const horizon = data.horizon,
    today = week?.days[0]?.date ?? new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(new Date(data.asOf));
  const sources = new Map((week?.sources ?? []).map((source) => [source.id, source]));
  for (const src of hour?.sources ?? [])
    if (!sources.has(src.id)) sources.set(src.id, { id: src.id, label: src.label, history: [], current: null });
  const preferred = [...sources.values()].sort(
    (a, b) =>
      (b.current?.days.filter((d) => Number.isFinite(d.high)).length ?? 0) -
      (a.current?.days.filter((d) => Number.isFinite(d.high)).length ?? 0),
  );
  let selected = preferred[0];
  let mode = "all",
    timer = null,
    liveLayer = null,
    scale = 24,
    dateIndex = 0;
  const periods = new Map();
  let disposed = false;
  const allDays = week?.days ?? [];
  const scaleChoices = [
    [24, "Day"],
    [12, "12h"],
    [6, "6h"],
    [3, "3h"],
    [1, "1h"],
  ];
  const scaleLabels = { 24: "Day", 12: "12 hours", 6: "6 hours", 3: "3 hours", 1: "Hour" };
  const clock = new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const clockAndZone = new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  function requestDay() {
    draw();
    if (scale === 24 || !selected || !allDays[dateIndex]) return;
    const date = allDays[dateIndex].date,
      source = selected.id,
      key = source + "/" + date;
    if (periods.has(key)) return;
    const pending = {};
    periods.set(key, pending);
    loadPeriods(date, source).then(
      (response) => {
        if (disposed) return;
        pending.value = response.periods;
        if (scale !== 24 && selected?.id === source && allDays[dateIndex]?.date === date) draw();
      },
      () => {
        if (disposed) return;
        pending.failed = true;
        if (scale !== 24 && selected?.id === source && allDays[dateIndex]?.date === date) draw();
      },
    );
  }
  const top = n("header", "weather-history-head"),
    heading = n("div");
  heading.append(n("h2", null, "How the forecast changed"));
  const tools = n("div", "weather-history-tools");
  const chooser = n("details", "weather-source-menu"),
    choice = n("summary", null, selected?.label ?? "No forecast source");
  const options = n("div", "weather-source-options");
  for (const source of preferred)
    options.append(
      button(
        source.label,
        () => {
          selected = source;
          choice.textContent = source.label;
          chooser.open = false;
          choice.focus();
          requestDay();
        },
        "secondary",
      ),
    );
  chooser.append(choice, options);
  chooser.hidden = preferred.length <= 1;
  const toggle = n("div", "weather-grid-metrics");
  toggle.setAttribute("role", "group");
  toggle.setAttribute("aria-label", "Forecast metric");
  for (const [id, label] of [
    ["all", "Weather"],
    ["heat", "Heat"],
    ["wet", "Storms"],
    ["cold", "Cold"],
    ["cloud", "Clouds"],
  ]) {
    const b = button(
      label,
      () => {
        mode = id;
        requestDay();
      },
      "secondary",
    );
    b.dataset.metric = id;
    toggle.append(b);
  }
  tools.append(toggle, chooser);
  top.append(heading, tools);
  const now = n("section", "weather-hour"),
    grid = n("section", "weather-revision-sheet");
  const scales = n("div", "weather-scale");
  scales.setAttribute("role", "group");
  scales.setAttribute("aria-label", "Time per row");
  for (const [size, label] of scaleChoices) {
    const b = button(label, () => {
      scale = size;
      requestDay();
    });
    b.dataset.zoom = size;
    b.setAttribute("aria-label", scaleLabels[size] + " per row");
    scales.append(b);
  }
  const dates = n("div", "weather-zoom-day");
  const previous = button("‹", () => {
      dateIndex--;
      requestDay();
    }),
    nextDay = button("›", () => {
      dateIndex++;
      requestDay();
    });
  previous.setAttribute("aria-label", "Previous forecast day");
  nextDay.setAttribute("aria-label", "Next forecast day");
  const dateText = n("strong");
  dateText.setAttribute("aria-live", "polite");
  dates.append(previous, dateText, nextDay);
  const zoom = n("div", "weather-scale-bar");
  zoom.append(scales, dates);
  zoom.hidden = !allDays.length;
  host.replaceChildren(now, top, zoom, grid);
  function stop() {
    clearTimeout(timer);
    timer = null;
  }
  function draw() {
    stop();
    liveLayer?.();
    liveLayer = null;
    for (const b of toggle.children) b.setAttribute("aria-pressed", String(b.dataset.metric === mode));
    grid.dataset.metric = mode;
    grid.dataset.zoom = scale;
    grid.style.setProperty("--replay-unit", replayRowHeight(scale) + "px");
    now.replaceChildren();
    const hourSource = hour?.sources.find((source) => source.id === selected?.id);
    const hourSlots = revisionSlots(
      (hourSource?.vintages ?? []).map((v) => ({ stamp: v.issuedAt ?? v.retrievedAt, issued: Boolean(v.issuedAt), value: v.value })),
      { today, zone, horizon },
    );
    const actual =
      hourSource?.component.observed ??
      (hour?.current && Date.parse(hour.current.observedAt) >= Date.parse(hour.targetAt) ? hour.current.temperature : null);
    const hourHeader = n("header", "weather-hour-head");
    hourHeader.append(n("h2", null, "Forecasts for this hour"), n("small", null, hourSource?.label ?? ""));
    now.append(hourHeader);
    if (hourSlots.some((e) => Number.isFinite(e?.value))) {
      const kv = n("div", "weather-hour-chart");
      kv.append(miniChart(hourSlots, horizon, extentFor([...hourSlots.map((e) => e?.value), actual]), actual));
      const labels = n("div", "weather-hour-axis");
      labels.append(n("span", null, horizon + "d ago"), n("span", null, Number.isFinite(actual) ? "Now · measured " + f(actual) : "Now"));
      now.append(
        kv,
        labels,
        button("Read forecast values", () => detailsDialog(zone, "heat", "This hour", hourSlots), "weather-text-button"),
      );
    } else
      now.append(
        n(
          "p",
          "weather-grid-note",
          data.archiveEnabled ? "No earlier forecast saved for this hour." : "Turn on the archive to start keeping forecasts.",
        ),
      );
    grid.replaceChildren();
    const zoomed = scale !== 24;
    for (const b of scales.children) b.setAttribute("aria-pressed", String(Number(b.dataset.zoom) === scale));
    dates.hidden = !zoomed;
    previous.disabled = dateIndex === 0;
    nextDay.disabled = dateIndex >= allDays.length - 1;
    const localDate = allDays[dateIndex]?.date;
    if (localDate) dateText.textContent = longDay(localDate);
    const key = selected?.id + "/" + localDate,
      detail = zoomed ? periods.get(key) : null;
    const detailedFrames = [...(detail?.value?.history ?? []), ...(detail?.value?.current ? [detail.value.current] : [])];
    const starts = detailedFrames.find((v) => v.detail.starts.length)?.detail.starts ?? [];
    if (zoomed && !starts.length) {
      const message = n(
        "p",
        "weather-grid-note",
        detail?.failed
          ? "Couldn’t load the hourly forecasts."
          : detail?.value
            ? "No hourly forecasts from this source for this day."
            : "Loading hourly forecasts…",
      );
      if (detail?.failed)
        message.append(
          button(
            "Retry",
            () => {
              periods.delete(key);
              requestDay();
            },
            "secondary",
          ),
        );
      grid.append(message);
      return;
    }
    const days = zoomed ? starts.filter((_, i) => i % scale === 0).map((time) => ({ date: localDate, time })) : allDays;
    // Episode offsets use fractions of the actual local day (23–25 hours at DST).
    const project = zoomed
      ? (offset) => {
          const hour = (offset - dateIndex) * starts.length;
          const last = days.length - 1,
            edge = last * scale;
          return hour <= edge ? hour / scale : last + (hour - edge) / (starts.length - edge);
        }
      : (offset) => offset;
    const titleFor = (day) => (zoomed ? clockAndZone.format(new Date(day.time)) : longDay(day.date));
    if (!days.length) {
      grid.append(n("p", "weather-grid-note", "The forecast feed isn’t available right now."));
      return;
    }
    const value = (period) =>
      mode === "wet"
        ? period?.precipitationMm
        : mode === "cold"
          ? scale === 1
            ? period?.high
            : period?.low
          : mode === "cloud"
            ? period?.recap?.meanCloudPercent
            : period?.high;
    const snapshotDay = (snapshot, index) => (zoomed ? snapshot.detail.windows[scale]?.[index] : snapshot.days[index]);
    const frames = [...(selected?.history ?? []), ...(selected?.current ? [selected.current] : [])];
    const frameStamp = (frame) => frame.issuedAt ?? frame.retrievedAt;
    const matrix = days.map((_day, i) =>
      revisionSlots(
        (zoomed ? detailedFrames : frames).map((frame) => {
          const day = snapshotDay(frame, i);
          return { stamp: frameStamp(frame), issued: Boolean(frame.issuedAt), value: value(day), day, live: frame.mode === "live" };
        }),
        { today, zone, horizon, offset: zoomed ? dateIndex : i },
      ),
    );
    const label =
      mode === "cloud"
        ? "Average cloud cover"
        : mode === "wet"
          ? zoomed
            ? "Precipitation"
            : "Daily precipitation"
          : mode === "cold"
            ? scale === 1
              ? "Temperature"
              : zoomed
                ? "Low"
                : "Daily low"
            : mode === "all"
              ? ""
              : scale === 1
                ? "Temperature"
                : zoomed
                  ? "High"
                  : "Daily high";
    const fmt = mode === "wet" ? inches : mode === "cloud" ? percent : f;
    const columns = Array.from({ length: horizon + 1 }, (_, index) => ({
      index,
      frame: frames
        .filter((frame) => (frame.mode === "live" ? index === horizon : daysAgo(today, frameStamp(frame), zone) === horizon - index))
        .sort((a, b) => Number(b.mode === "live") - Number(a.mode === "live") || frameStamp(b).localeCompare(frameStamp(a)))[0],
    }));
    const visibleBands = (entry) => frameBands(entry, mode, horizon).filter((e) => project(e.end) > 0 && project(e.start) < days.length);
    const levels = columns.filter(
      (entry) => entry.frame && (matrix.some((row) => Number.isFinite(row[entry.index]?.value)) || visibleBands(entry).length),
    );
    const bar = n("div", "weather-grid-bar"),
      unit = n("span", null, label);
    const enter = button("Replay", () => start(), "secondary weather-replay-enter");
    const playIcon = s("svg", { viewBox: "0 0 16 16", width: 13, height: 13, "aria-hidden": "true" });
    playIcon.append(s("path", { d: "M5 2.8 13 8 5 13.2Z", fill: "currentColor" }));
    enter.prepend(playIcon);
    enter.disabled = levels.length < 2;
    bar.append(unit, enter);
    grid.append(bar);
    const readout = n("div", "weather-playback-controls"),
      frameLabel = n("span");
    const play = button("Pause", () => (timer === null ? run() : stopPlay()), "secondary");
    const done = button("Back to chart", () => end(), "secondary");
    const control = n("input");
    control.type = "range";
    control.min = 0;
    control.max = Math.max(0, levels.length - 1);
    control.step = 1;
    control.setAttribute("aria-label", "Forecast playback position");
    control.addEventListener("input", () => {
      stopPlay();
      move(Number(control.value));
    });
    readout.append(frameLabel, play, done, control);
    readout.hidden = true;
    const axes = axis(horizon, today),
      entries = n("div", "weather-grid-entries");
    const wash = n("div", "weather-grid-wash"),
      playback = n("div", "weather-flow"),
      smoke = n("div", "weather-flow-band");
    playback.append(smoke);
    entries.append(wash, playback);
    const lead = zoomed ? [dateIndex, scale / starts.length] : [0, 1];
    wash.append(swath(columns, days.length, horizon, mode, project, frameBands, plotX, matrix, lead));
    const viewport = n("div", scale === 1 ? "weather-hour-scroll" : null);
    if (scale === 1) {
      viewport.tabIndex = 0;
      viewport.setAttribute("aria-label", "Hourly forecast rows");
      viewport.setAttribute("role", "region");
    }
    viewport.append(entries);
    const notes = {
      wet: "Rain, snow, gusts and thunder.",
      cloud: "Cloud banks show hours forecast to be at least 60% cloudy.",
      cold: "Bands mark forecast hours at or below freezing.",
      heat: "Bands mark forecast hours at or above 85°F.",
    };
    const status = n("p", "weather-grid-note", notes[mode] ?? "");
    const legend = n("div", "weather-art-legend");
    if (mode === "all") {
      for (const [kind, name] of [
        ["rain", "Rain"],
        ["snow", "Snow"],
        ["sun", "Sun"],
        ["cloud", "Clouds"],
        ["temperature", "Cool to warm"],
        ["wind", "Wind streaks"],
        ["thunder", "Thunder"],
      ]) {
        const tag = n("span", null, name),
          swatch = n("i");
        swatch.dataset.weather = kind;
        tag.prepend(swatch);
        legend.append(tag);
      }
    }
    const episodeNote = n("div", "weather-episode-note");
    episodeNote.hidden = true;
    const vignette = n("div", "weather-vignette");
    grid.append(vignette, episodeNote);
    const latest = [];
    for (const [i, day] of days.entries()) {
      const title = zoomed ? clock.format(new Date(day.time)) : i === 0 ? "Today" : i === 1 ? "Tomorrow" : shortDay(day.date);
      const slots = matrix[i],
        live = slots[horizon]?.live ? slots[horizon]?.value : null;
      const row = button(
        null,
        () => detailsDialog(zone, mode, zoomed ? longDay(day.date) + " · " + titleFor(day) : titleFor(day), slots),
        "weather-grid-row",
      );
      const liveDay = slots[horizon]?.live ? slots[horizon]?.day : null;
      const setLabel = (forecast, prefix) =>
        row.setAttribute(
          "aria-label",
          titleFor(day) +
            ", " +
            prefix +
            ", " +
            (mode === "all"
              ? [
                  scale === 1 ? f(forecast?.high) : f(forecast?.high) + " high",
                  scale !== 1 ? f(forecast?.low) + " low" : null,
                  recapLine(forecast),
                ]
                  .filter(Boolean)
                  .join(", ")
              : fmt(value(forecast))) +
            ". View saved forecasts",
        );
      setLabel(liveDay, "Latest");
      const target = n("span", "weather-grid-day", title);
      if (!zoomed) target.append(n("small", null, day.date.slice(5).replace("-", "/")));
      else if (days.filter((other) => clock.format(new Date(other.time)) === title).length > 1) {
        target.textContent = titleFor(day);
      }
      const track = n("span", "weather-grid-track"),
        barFill = n("span", "weather-flow-intensity");
      track.append(barFill);
      const display = n(mode === "all" ? "span" : "strong", "weather-grid-value" + (mode === "all" ? " weather-recapped-value" : ""));
      if (mode === "all") displayWeather(display, liveDay);
      else display.textContent = fmt(live);
      row.replaceChildren(target, track, display);
      entries.append(row);
      latest.push({ display, live, barFill, liveDay, setLabel });
    }
    grid.append(axes, readout, episodeNote, viewport, legend, status);
    if (
      !matrix.some((row) => row.slice(0, -1).some((entry) => Number.isFinite(entry?.value))) &&
      !columns.slice(0, -1).some((entry) => visibleBands(entry).length)
    )
      status.textContent =
        mode === "wet" && !matrix.some((row) => row.some((entry) => Number.isFinite(entry?.value)))
          ? "No complete precipitation totals from this source."
          : "No earlier comparable forecasts saved.";
    let frame = 0,
      prior = null,
      priorIndex = null,
      playing = false;
    function stopPlay() {
      stop();
      playing = false;
      play.textContent = "Play";
      play.setAttribute("aria-pressed", "false");
    }
    function move(next) {
      const level = levels[next];
      if (!level) return;
      frame = next;
      control.value = String(next);
      frameLabel.textContent =
        (level.frame.mode === "live" ? "Latest · " : level.frame.issuedAt ? "Issued " : "Saved ") +
        timestamp(frameStamp(level.frame), zone);
      control.setAttribute("aria-valuetext", frameLabel.textContent);
      const values = matrix.map((row) => row[level.index]?.value);
      const allBands = visibleBands(level);
      const bands =
        mode === "wet"
          ? allBands.filter(
              (e) =>
                ["wet", "rain", "snow"].includes(e.kind) ||
                !allBands.some((r) => ["wet", "rain", "snow"].includes(r.kind) && r.start < e.end && r.end > e.start),
            )
          : allBands;
      const ranked = [...bands].sort((a, b) => bandStrength(b) - bandStrength(a) || b.hours - a.hours);
      const lead = mode === "wet" ? (ranked.find((b) => b.kind === "wet") ?? ranked[0]) : ranked[0];
      const adjacent = Math.abs(level.index - priorIndex) === 1;
      const continuations = adjacent ? bands.filter((b) => sameFeature(prior, b)) : [];
      const nextBand = replayFocus(lead, continuations, bandStrength);
      const slid = continuations.length === 1 && nextBand === continuations[0];
      smoke.dataset.glide = String(slid);
      smoke.hidden = !nextBand;
      if (nextBand) {
        positionBand(smoke, nextBand, project, days.length, frameStamp(level.frame), scale);
      }
      playback.querySelectorAll(".weather-flow-extra").forEach((x) => x.remove());
      const clouds =
        mode === "wet"
          ? sharedCloudHours(
              frameBands(level, "cloud", horizon),
              bands.filter((b) => ["rain", "wet", "snow"].includes(b.kind)),
            )
          : [];
      for (const band of [...clouds, ...bands].filter((b) => b !== nextBand && project(b.end) > 0 && project(b.start) < days.length)) {
        const extra = n("div", "weather-flow-band weather-flow-extra");
        positionBand(extra, band, project, days.length, frameStamp(level.frame), scale);
        playback.append(extra);
      }
      const strongest = nextBand;
      updateWeatherVignette(vignette, strongest, allBands, bandStrength);
      episodeNote.textContent = strongest ? episodeCaption(strongest, zone) : "No qualifying weather in this forecast.";
      if (strongest && ["wet", "heat", "cold"].includes(strongest.kind)) {
        const votes = preferred.flatMap((source) => {
          const sample =
            level.frame.mode === "live"
              ? source.current
              : [...source.history].reverse().find((frame) => daysAgo(today, frameStamp(frame), zone) === horizon - level.index);
          if (!sample?.episodes) return [];
          const inside = sample.days.slice(Math.floor(strongest.start), Math.ceil(strongest.end));
          if (
            !inside.length ||
            inside.some(
              (day) => !Number.isFinite(strongest.kind === "wet" ? day.precipitationMm : strongest.kind === "cold" ? day.low : day.high),
            )
          )
            return [];
          return [sample.episodes.some((e) => e.kind === strongest.kind && e.start < strongest.end && e.end > strongest.start)];
        });
        if (votes.length > 1 && votes.includes(false) && votes.includes(true))
          episodeNote.append(
            n(
              "small",
              null,
              "Models disagree: " + votes.filter(Boolean).length + " of " + votes.length + " show this signal in the same window.",
            ),
          );
      }
      prior = nextBand;
      priorIndex = level.index;
      latest.forEach(({ display, barFill, setLabel }, i) => {
        const amount = values[i],
          point = matrix[i][level.index]?.day;
        if (mode === "all") displayWeather(display, point);
        else display.textContent = fmt(amount);
        setLabel(point, frameLabel.textContent);
        const e = bands.find((b) => project(b.start) < i + 1 && project(b.end) > i);
        barFill.style.setProperty("--intensity", e ? bandStrength(e) : 0);
      });
    }
    function tick() {
      if (!playing) return;
      if (!grid.isConnected || host.closest(".ask-page")?.matches('[data-turn="ready"],[data-turn="loading"]')) {
        stopPlay();
        return;
      }
      if (frame >= levels.length - 1) {
        stopPlay();
        return;
      }
      move(frame + 1);
      timer = setTimeout(tick, 1120);
    }
    function run() {
      if (playing) return;
      if (frame >= levels.length - 1) {
        prior = null;
        move(0);
      }
      playing = true;
      play.textContent = "Pause";
      play.setAttribute("aria-pressed", "true");
      timer = setTimeout(tick, 1120);
    }
    function start() {
      if (levels.length < 2) return;
      grid.classList.add("weather-playing");
      readout.hidden = false;
      episodeNote.hidden = false;
      bar.hidden = true;
      axes.hidden = true;
      prior = null;
      move(0);
      play.focus({ preventScroll: true });
      if (window.matchMedia("(max-width:540px)").matches) grid.scrollIntoView({ block: "start" });
      run();
    }
    function end() {
      stopPlay();
      grid.classList.remove("weather-playing");
      readout.hidden = true;
      episodeNote.hidden = true;
      bar.hidden = false;
      axes.hidden = false;
      latest.forEach(({ display, live, liveDay, setLabel }) => {
        if (mode === "all") displayWeather(display, liveDay);
        else display.textContent = fmt(live);
        setLabel(liveDay, "Latest");
      });
      enter.focus();
    }
    liveLayer = () => {
      grid.classList.remove("weather-playing");
    };
  }
  draw();
  return () => {
    disposed = true;
    stop();
  };
}

export function mountWeatherLanding({ hero, history, fetchData, locate, onWeather }) {
  let controller = null,
    dispose = null;
  return {
    async load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      dispose?.();
      dispose = null;
      history.replaceChildren();
      history.hidden = true;
      const spot = locate();
      if (!spot) {
        hero.replaceChildren(n("p", "weather-loading", "Choose a location to see its weather."));
        return;
      }
      hero.replaceChildren(n("p", "weather-loading", "Checking current weather…"));
      const params = new URLSearchParams({ latitude: spot.latitude, longitude: spot.longitude, timezone: spot.timezone });
      try {
        const answer = await fetchData("weatherLanding?" + params, signal);
        if (signal.aborted) return;
        renderHero(hero, answer, spot.timezone);
        const { condition, daylight } = answer.estimate ?? {};
        const visual =
          condition === "clear" || condition === "night"
            ? "sunny"
            : condition?.startsWith("partlyCloudy") || condition === "mostlyClear"
              ? "partly-cloudy"
              : condition === "overcast"
                ? "cloudy"
                : /snow/i.test(condition ?? "")
                  ? "snow"
                  : /fog/i.test(condition ?? "")
                    ? "fog"
                    : condition
                      ? "rain"
                      : "neutral";
        onWeather?.({ condition: visual, isDay: daylight !== "night" });
        dispose = drawHistory(history, answer, spot.timezone, (date, source) => {
          const detail = new URLSearchParams(params);
          detail.set("detailDate", date);
          detail.set("source", source);
          return fetchData("weatherLanding?" + detail, signal);
        });
        history.hidden = false;
      } catch {
        if (!signal.aborted) hero.replaceChildren(n("p", "weather-loading", "Weather unavailable right now."));
      }
    },
    close() {
      controller?.abort();
      dispose?.();
    },
  };
}
