import { forecastPrecipitation, homeForecastIconReading } from "./home-precipitation.js";
import { bindWeatherPreview, fitForecastIcon, forecastCellWind, openWeatherDetails, stationTemperatureIcon, weatherAmountDetails, weatherAmountMark } from "./home-weather-preview.js";
import { dateText, temp } from "./same-date-weather.js";
import { hourlyPrecipitationIntensity, weatherIcon, weatherIconLabels } from "./weather-icon.js";

const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const compactHourIcon = (reading, hourlyPrecipitation = false) =>
  weatherIcon(homeForecastIconReading(reading), "us", { hourlyPrecipitation, windDisplay: forecastCellWind(reading) ? "stream" : "off" });

export function renderHomeDayTile(item, { open, today, yesterday, preview }, historical = false) {
  const li = make("li"),
    a = make("button");
  a.type = "button";
  a.dataset.historyCell = item.date + ":header";
  a.addEventListener("click", () => open(item, a));
  const relative = item.date === today ? "Today" : item.date === yesterday ? "Yesterday" : "";
  if (item.date === today) a.setAttribute("aria-current", "date");
  const computedLabel = [relative, dateText(item.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })]
    .filter(Boolean)
    .join(", ");
  const weather = weatherIconLabels[forecastPrecipitation(item).condition];
  const missing = historical && item.kind === "missing";
  const provenance = historical ? (item.source ?? (missing ? "No weather available" : "Loading")) : "Forecast";
  const detail =
    item.kind === "station"
      ? "Recorded reading, " + provenance + (weather ? "; conditions estimated" : "")
      : item.kind === "estimate"
        ? "Historical estimate, " + provenance
        : provenance;
  if (weather || Number.isFinite(item.high) || Number.isFinite(item.low))
    a.dataset.reading = historical ? (item.kind === "station" ? "recorded" : "estimate") : "forecast";
  a.setAttribute(
    "aria-label",
    computedLabel +
      (weather ? ", " + weather : "") +
      ", " +
      detail +
      (Number.isFinite(item.high) || Number.isFinite(item.low) ? ", high " + temp(item.high) + ", low " + temp(item.low) : ""),
  );
  if (historical) {
    li.dataset.past = item.kind ?? "loading";
  }
  bindWeatherPreview(
    a,
    () => preview?.() ?? ({
      day: item,
      showHourly: (!historical && a.dataset.reading === "forecast") || item.kind === "station",
      hourly: item.hourly,
      date: item.date,
      label: historical ? (item.kind === "estimate" ? "Historical estimate" : "Actual") : "Forecast",
      source: item.source ?? (historical ? null : "Open-Meteo"),
      missing: missing ? "No reading" : item.kind === "loading" ? "Loading" : null,
    }),
    { enabled: () => !a.closest(".timeline-open") },
  );
  const icon = (item.condition || item.denseFog ? compactHourIcon(item) : null) ?? make("span", "", "week-icon-gap");
  if (icon.namespaceURI === "http://www.w3.org/2000/svg") fitForecastIcon(icon, item);
  icon.querySelector("title")?.remove();
  icon.setAttribute("aria-hidden", "true");
  const readings = make("span", null, "week-degree");
  readings.append(make("strong", temp(item.high)), make("span", temp(item.low)));
  const name = make("span", null, "week-day");
  const dayline = make("span", null, "week-dayline");
  dayline.append(make("span", dateText(item.date, { weekday: "short" }), "week-weekday"));
  name.append(dayline, make("span", dateText(item.date, { month: "short", day: "numeric" }), "week-calendar-date"));
  a.append(name, icon, readings);
  const amounts = weatherAmountMark(item);
  if (amounts) {
    const label = a.getAttribute("aria-label");
    a.setAttribute("aria-label", [label, ...weatherAmountDetails(item)].join(", "));
    a.append(amounts);
  }
  li.append(a);
  return li;
}

/** Same compact two-hour range for real readings and loading placeholders. */
export function homeHourlyBlockLabel(hour) {
  const compactHour = value => {
    const local = ((value % 24) + 24) % 24;
    return { number: local % 12 || 12, half: local < 12 ? "a" : "p" };
  };
  const from = compactHour(hour), until = compactHour(hour + 2);
  return from.number + (from.half === until.half ? "" : from.half) + "–" + until.number + until.half;
}

/** A narrow chronological strip; keep original hourly values, never interpolate observations. */
export function homeHourlyStrip(samples, { date, timezone, current, past, stormTiming = [], focusTime, detail, hourWindow }) {
  const alignToDay = Boolean(hourWindow);
  let rows = samples.flatMap((sample) => {
    const condition = forecastPrecipitation(sample).condition;
    const temperature = sample.temperature ?? sample.high;
    return Number.isFinite(temperature) || Object.hasOwn(weatherIconLabels, condition) ? [{ ...sample, condition, temperature }] : [];
  });
  if (!rows.length && !alignToDay && (past || !stormTiming.length)) return null;
  const strip = make("section", null, "home-hourly");
  strip.tabIndex = 0;
  strip.setAttribute("role", "region");
  strip.setAttribute("aria-label", (past ? "Hourly readings and estimates for " : "Hourly forecast for ") + dateText(date) + ", temperatures in Fahrenheit");
  if (!rows.length && !alignToDay) {
    for (const window of stormTiming) {
      if (!window?.starts || !window?.ends) continue;
      const kind = { rain: "Rain", snow: "Snow", thunder: "Thunder", ice: "Ice", precipitation: "Precipitation" }[window.kind];
      if (!kind) continue;
      const event = make("span", null, "home-hour-event");
      event.append(make("strong", kind), make("span", window.starts + "–" + window.ends));
      strip.append(event);
    }
    return strip.childElementCount ? strip : null;
  }
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric" });
  const nowSlot = hourWindow?.nowHour ?? -1;
  if (hourWindow) {
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    const { firstHour, previousDate, nextDate } = hourWindow;
    const seen = new Map();
    for (const entry of rows) {
      if (!entry.time) continue;
      const offset = /Z$|[+-]\d\d:\d\d$/.test(entry.time);
      const instant = offset ? Date.parse(entry.time) : NaN;
      if (offset && !Number.isFinite(instant)) continue;
      const local = offset ? clock.format(instant).replace(" ", "T") : entry.time;
      const localDate = local.slice(0, 10);
      const hour = Number(local.slice(11, 13));
      if (!Number.isInteger(hour) || hour < 0 || hour > 23 || (localDate !== date && localDate !== nextDate)) continue;
      const index = hour + (localDate === nextDate ? 24 : 0);
      seen.set(index, seen.has(index) ? null : entry);
    }
    rows = Array.from({ length: 48 - firstHour }, (_, i) => {
      const hour = firstHour + i;
      const slotDate = hour < 0 ? previousDate : hour < 24 ? date : nextDate;
      return { ...(seen.get(hour) ?? {
        time: slotDate + "T" + String((hour + 24) % 24).padStart(2, "0") + ":00", missingHour: true,
      }), hour, slotDate };
    });
  }
  const labels = rows.map(({ time }) => {
    if (!time) return "";
    if (time.endsWith("Z") || /[+-]\\d\\d:\\d\\d$/.test(time)) {
      const stamp = Date.parse(time);
      return Number.isFinite(stamp) ? formatter.format(stamp) : "";
    }
    const h = Number(time.slice(11, 13));
    return Number.isInteger(h) && h >= 0 && h <= 23 ? (h % 12 || 12) + (h < 12 ? " AM" : " PM") : "";
  });
  const duplicateLabels = new Set(labels.filter((label, index) => labels.indexOf(label) !== index));
  const precise = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const currentHour = current?.time?.slice(0, 13);
  const firstStorm = stormTiming.find(({ from }) => Number.isFinite(from) && from >= 0 && from <= 1);
  const morning = firstStorm ? Math.round(firstStorm.from * 24) : 8;
  const focusHour = Math.max(0, morning - 1);
  const firstHour = rows.findIndex(({ time }) => Number(time?.slice(11, 13)) === focusHour);
  for (const [i, sample] of rows.entries()) {
    const label = labels[i];
    if (!label) continue;
    if (alignToDay && (sample.hour - nowSlot) % 2 !== 0) continue;
    const here = alignToDay ? sample.hour === nowSlot : currentHour && sample.time.slice(0, 13) === currentHour;
    const reading = here ? { ...sample, ...current } : sample;
    const following = alignToDay && !here && sample.hour > nowSlot ? rows[i + 1] : null;
    const maxAmount = key => {
      const known = [reading[key], following?.[key]].filter(Number.isFinite);
      return known.length ? Math.max(...known) : undefined;
    };
    // The visual mark describes any rain or snow during the block; the
    // individual hour and exact quantity stay in the graph and details.
    const iconReading = following ? { ...reading, rainMm: maxAmount("rainMm"), snowfallCm: maxAmount("snowfallCm") } : reading;
    let measured;
    const condition = weatherIconLabels[forecastPrecipitation(iconReading).condition];
    const temperature = Number.isFinite(reading.temperature) ? temp(reading.temperature) : "";
    const item = make("button", null, "home-hour");
    item.type = "button";
    if (alignToDay) item.dataset.hourIndex = String(sample.hour);
    if (hourWindow?.loading || sample.missingHour && (!following || following.missingHour) && !here) item.disabled = true;
    else item.setAttribute("aria-haspopup", "dialog");
    if (i === firstHour && !currentHour) item.dataset.hourStart = "";
    if (focusTime?.(sample.time)) item.dataset.calendarHour = "";
    const block = alignToDay ? homeHourlyBlockLabel(sample.hour) : "";
    const time = make("time", here ? "Now" : block || label.toLowerCase().replace(" ", ""));
    time.dateTime = sample.time;
    let longTime = sample.slotDate === hourWindow?.nextDate && alignToDay ? "Tomorrow, " + label
      : sample.slotDate === hourWindow?.previousDate && alignToDay ? "Yesterday, " + label : label;
    if (duplicateLabels.has(label) && sample.time.endsWith("Z")) longTime = precise.format(Date.parse(sample.time));
    item.setAttribute(
      "aria-label",
      [longTime, temperature, condition, sample.missingHour ? "No hourly card" : "", sample.kind === "estimate" ? "Historical estimate" : ""].filter(Boolean).join(", "),
    );
    item.addEventListener("click", () => {
      const label = here ? measured?.label ?? "Now · " + longTime : longTime + (measured
        ? " · " + measured.label : past ? sample.kind === "estimate" ? " · Estimate" : " · Reading" : " · Forecast");
      const model = {
        day: { ...(measured ? { temperature: measured.temperature, observed: true, condition: measured.condition } : reading),
          kind: "current", high: undefined, low: undefined },
        date: sample.slotDate ?? date, label, source: measured ? measured.source : reading.source,
        eventTime: !sample.time.endsWith("Z") ? sample.time.slice(11, 16) : undefined,
      };
      openWeatherDetails(detail ? detail(model) : model, item);
    });
    item.classList.toggle("home-hour-estimate", sample.kind === "estimate");
    item.append(time);
    if (condition) {
      const icon = compactHourIcon(iconReading, true);
      const intensities = ["rain", "snow"].flatMap(kind => {
        const count = icon.querySelectorAll(`[data-hourly-precip-mark="${kind}"]`).length;
        return count ? [hourlyPrecipitationIntensity(count) + " " + kind] : [];
      });
      if (intensities.length) {
        item.setAttribute("aria-label", [longTime, temperature, condition, ...intensities,
          sample.kind === "estimate" ? "Historical estimate" : ""].filter(Boolean).join(", "));
      }
      fitForecastIcon(icon, iconReading);
      icon.querySelector("title")?.remove();
      icon.setAttribute("aria-hidden", "true");
      item.append(icon);
    } else item.append(temperature ? stationTemperatureIcon() : make("span", "", "home-hour-gap"));
    const measure = make("span", hourWindow?.loading ? "" : temperature || "–", "home-hour-temp");
    if (hourWindow?.loading) measure.classList.add("home-loading-hour-temperature");
    item.append(measure);
    if (alignToDay) item.useStationReading = ({ temperature, source, label, condition }) => {
      if (hourWindow?.loading && !Number.isFinite(temperature)) return;
      measured = { temperature, source, label, condition };
      measure.classList.remove("home-loading-hour-temperature");
      if (Number.isFinite(temperature) && item.disabled) {
        item.disabled = false;
        item.setAttribute("aria-haspopup", "dialog");
      }
      measure.textContent = Number.isFinite(temperature) ? temp(temperature) : "–";
      item.title = source ? label + " · " + source : label;
      const icon = item.querySelector(":scope > svg, :scope > .home-hour-gap");
      const stationSky = forecastPrecipitation({ condition }).condition;
      const stationLabel = weatherIconLabels[stationSky];
      let skyLabel = "";
      if (stationLabel) {
        const replacement = compactHourIcon({ condition: stationSky, daylight: reading.daylight }, true);
        fitForecastIcon(replacement, { condition: stationSky });
        replacement.querySelector("title")?.remove();
        replacement.setAttribute("aria-hidden", "true");
        icon?.replaceWith(replacement);
        item.dataset.hourIconSource = "station";
        skyLabel = stationLabel;
      } else if (icon?.matches("svg:not([data-station-temperature-icon])")) {
        item.dataset.hourIconSource = "estimate";
        const estimateLabel = weatherIconLabels[forecastPrecipitation(iconReading).condition];
        if (estimateLabel) skyLabel = "Estimated sky: " + estimateLabel;
      } else if (Number.isFinite(temperature) && icon?.classList.contains("home-hour-gap")) {
        icon.replaceWith(stationTemperatureIcon());
      }
      item.setAttribute("aria-label", [here ? "Now" : longTime, measure.textContent, item.title, skyLabel].filter(Boolean).join(", "));
      if (here) item.dataset.nowSource = "station";
    };
    if (here) {
      item.setAttribute("aria-current", "time");
      if (alignToDay) {
        item.dataset.nowSource = "forecast";
        item.title = "Current forecast estimate";
      }
    }
    strip.append(item);
  }
  return strip.childElementCount ? strip : null;
}

export function hourlyColumnCount(width, minimum, count) {
  return Math.min(count, Math.max(1, Math.floor(width / minimum)));
}

/** Keep both edges on whole hours after a swipe, resize or keyboard step. */
export function mountHourlyTrack(strip) {
  const panel = make("div", null, "home-hourly-panel");
  panel.append(strip);
  const hours = [...strip.querySelectorAll(".home-hour")];
  if (!hours.length) return { panel, release() {} };
  panel.dataset.hourSlots = "";
  const calendarTarget = hours.findIndex(item => item.hasAttribute("data-calendar-hour"));
  const nowTarget = hours.findIndex(item => item.matches('[aria-current="time"]'));
  const target = calendarTarget >= 0 ? calendarTarget : nowTarget >= 0 ? nowTarget
    : hours.findIndex(item => item.hasAttribute("data-hour-start"));
  const earlier = make("button", null, "home-hour-nav");
  const later = make("button", null, "home-hour-nav");
  for (const [button, direction, label] of [[earlier, -1, "Earlier hours"], [later, 1, "Later hours"]]) {
    button.type = "button";
    button.setAttribute("aria-label", label);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    const chevron = document.createElementNS(icon.namespaceURI, "path");
    chevron.setAttribute("d", direction < 0 ? "m10 4-4 4 4 4" : "m6 4 4 4-4 4");
    icon.append(chevron);
    button.append(icon);
    button.addEventListener("click", () => step(direction));
  }
  panel.prepend(earlier);
  panel.append(later);
  let columns = 0, width = 0, slot = 0;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const snug = matchMedia("(max-width: 650px)");
  const first = () => slot ? Math.round(strip.scrollLeft / slot) : 0;
  const limit = () => Math.max(0, hours.length - columns);
  const nav = () => {
    const at = first();
    earlier.disabled = at <= 0;
    later.disabled = at >= limit();
  };
  const move = (index, smooth = false) => {
    const at = Math.max(0, Math.min(limit(), index));
    strip.scrollTo({ left: at * slot, behavior: smooth && !reducedMotion.matches ? "smooth" : "instant" });
    nav();
  };
  function step(delta) { move(first() + delta, true); }
  const resize = () => {
    const next = strip.clientWidth;
    if (!next || next === width) return;
    const previous = first();
    width = next;
    const initial = !columns;
    columns = hourlyColumnCount(width, snug.matches ? 45 : 58, hours.length);
    strip.style.setProperty("--hour-columns", String(columns));
    slot = hours[0].getBoundingClientRect().width;
    move(initial && target >= 0 ? target - (calendarTarget < 0 && hours[target].matches('[aria-current="time"]') ? (strip.querySelector("[data-hour-index]") ? 1 : Math.floor(columns / 2)) : 0) : previous);
  };
  strip.addEventListener("keydown", (event) => {
    const at = first();
    const index = { ArrowLeft: at - 1, ArrowRight: at + 1, PageUp: at - columns, PageDown: at + columns, Home: 0, End: limit() }[event.key];
    if (event.defaultPrevented || index === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    move(index, true);
  });
  strip.addEventListener("scroll", nav, { passive: true });
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(strip);
  return { panel, release: () => resizeObserver.disconnect() };
}
