/** One Home preview, outside the clipped day track, shared by forecast and observed cells. */
import { forecastPrecipitation, homeForecastIconReading, relevantAirQuality } from "./home-precipitation.js";
import { dateText, temp } from "./same-date-weather.js";
import { displayWeatherTemperature, readWeatherUnits, weatherTemperatureSuffix } from "./weather-units.js";
import { weatherIcon, weatherIconLabels, weatherIconPaths } from "./weather-icon.js";

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}
const conditionKey = (day) => forecastPrecipitation(day).condition || (day?.denseFog ? "fog" : "");
const cloud = (day) => day?.recap?.meanCloudPercent ?? day?.cloudPercent;
const wind = (day) => day?.recap?.windKmh ?? day?.windKmh;
const gust = (day) => day?.recap?.gustKmh ?? day?.gustKmh;
const kmPerMile = 1.609344;
const mph = (kmh) => Math.round(kmh / kmPerMile);
export function forecastCellWind(day) {
  const speed = wind(day);
  const peak = gust(day);
  if (!Number.isFinite(speed) || speed <= 10 * kmPerMile) return null;
  return { wind: mph(speed), gust: Number.isFinite(peak) && peak - speed >= 10 * kmPerMile - 1e-9 ? mph(peak) : null };
}

function windDetails(day) {
  const reading = forecastCellWind(day);
  if (!reading) return [];
  const peak = reading.gust !== null ? ["Gusts " + reading.gust + " mph"] : [];
  const atInstant = day?.kind === "current" || day?.expectedHours === 1;
  return [(atInstant ? "Wind " : "Max wind ") + reading.wind + " mph", ...peak];
}

const finite = Number.isFinite;

const stormTypes = { rain: "Rain", snow: "Snow", ice: "Ice", thunder: "Thunder", precipitation: "Precip." };

function validStormWindows(day) {
  return (Array.isArray(day?.stormTiming) ? day.stormTiming : []).filter(
    (window) =>
      window &&
      Object.hasOwn(stormTypes, window.kind) &&
      finite(window.from) &&
      finite(window.to) &&
      window.from >= 0 &&
      window.to <= 1 &&
      window.to > window.from &&
      typeof window.starts === "string" &&
      typeof window.ends === "string",
  );
}

export function stormTimingMark(day) {
  const windows = validStormWindows(day);
  if (!windows.length) return null;
  const line = node("span", "revision-storm-timing");
  line.setAttribute("aria-hidden", "true");
  for (const interval of windows) {
    const segment = node("span");
    segment.dataset.stormWindow = interval.kind;
    segment.style.left = 100 * interval.from + "%";
    segment.style.width = 100 * (interval.to - interval.from) + "%";
    line.append(segment);
  }
  return line;
}

const hasSnow = (day) => forecastPrecipitation(day).snow;
const amountText = (mm, digits) => {
  const inches = mm / 25.4;
  const floor = 10 ** -digits;
  return inches > 0 && inches < floor ? "<" + floor : Number(inches.toFixed(digits)).toString();
};
export function weatherAmounts(day) {
  if (!day) return [];
  const amounts = [];
  const snow = hasSnow(day);
  const rain = day.rainMm;
  if (finite(rain) && rain > 0) amounts.push({ kind: "rain", label: "Rain", mm: rain, digits: 2 });
  const snowMm = day.snowAccumulationMm;
  if (finite(snowMm) && (snowMm > 0 || (snow && snowMm === 0))) amounts.push({ kind: "snow", label: "Projected snowpack gain", mm: snowMm, digits: 1 });
  const total = day.precipitationMm ?? day.recap?.precipitationMm;
  if (!snow && !amounts.length && finite(total) && total > 0)
    amounts.push({ kind: "precip", label: "Precipitation", mm: total, digits: 2 });
  return amounts;
}

export const weatherAmountDetails = (day) =>
  weatherAmounts(day).map(({ label, mm, digits }) => label + ": " + amountText(mm, digits) + " in");

export function weatherAmountMark(day) {
  const amounts = weatherAmounts(day);
  if (!amounts.length) return null;
  const strip = node("span", "home-cell-amounts");
  strip.setAttribute("aria-hidden", "true");
  const svg = (tag, attrs) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    return element;
  };
  for (const { kind, mm, digits } of amounts) {
    const value = node("span", "home-cell-amount");
    value.dataset.amount = kind;
    const icon = svg("svg", { viewBox: "-6 -6 12 12", focusable: "false" });
    icon.append(
      svg(
        "path",
        kind === "snow"
          ? { d: weatherIconPaths.snowflake, stroke: "currentColor", "stroke-width": "1.15", fill: "none" }
          : { d: "M0 -5C-1 -3 -4 0 -4 2a4 4 0 008 0C4 0 1 -3 0 -5Z", fill: "currentColor" },
      ),
    );
    const measure = node("span");
    const number = amountText(mm, digits);
    if (number.startsWith("0.")) {
      measure.append(node("span", "home-amount-leading-zero", "0"), document.createTextNode(number.slice(1) + "″"));
    } else measure.append(document.createTextNode(number + "″"));
    value.append(icon, measure);
    strip.append(value);
  }
  return strip;
}

export function hasWeatherReading(day) {
  return Boolean(
    day &&
    ([day.temperature, day.high, day.low, day.precipitationMm, day.rainMm, day.snowAccumulationMm, day.snowfallCm, cloud(day), wind(day), gust(day)].some(finite) ||
      conditionKey(day) || day?.hourly?.some(slot=>slot?.some(finite))),
  );
}

export function dailyCellPreview(day, date, lead, today, source) {
  const label = lead
    ? (day?.capturedAt ? "Captured " : "") + lead + (lead === 1 ? " day before" : " days before")
    : date === today
      ? "So far today"
      : day?.estimatedContext
        ? "Measured precipitation · Other readings estimated"
        : day?.kind === "estimate"
        ? "Historical estimate"
        : "Actual";
  const missing = hasWeatherReading(day)
    ? ""
    : lead
      ? "No archived forecast"
      : date === today
        ? "Current conditions unavailable"
        : date > today
          ? "No observations yet"
          : "No reading";
  return {
    day,
    date,
    label,
    source: lead > 0 ? (day?.forecastLead === lead ? "Latest · " + day.source : day?.capturedAt ? "Saved forecast" + (day.source ? " · " + day.source : "") : source) : day?.source,
    missing,
  };
}

export function weatherPreviewName({ date, label, day, source }) {
  const details = [dateText(date, { weekday: "short", month: "short", day: "numeric" }), label];
  if (day?.kind === "current" && source) details.push(source);
  if (day?.temperatureEstimated) {
    if (finite(day.high)) details.push("Estimated high " + temp(day.high));
    if (finite(day.low)) details.push("Estimated low " + temp(day.low));
  }
  if (relevantAirQuality(day?.airQualityIndex)) details.push("U.S. AQI " + Math.round(day.airQualityIndex));
  details.push(...weatherAmountDetails(day), ...windDetails(day));
  return details.join(" · ");
}

const chartMetrics = [
  { name: "Temp", key: "temperature", convert: displayWeatherTemperature, temperatureUnit: true, range: true },
  { name: "Rain", key: "rain", convert: (mm) => mm / 25.4, unit: "″", bars: true },
  { name: "Snow", key: "snow", convert: (cm) => cm / 2.54, unit: "″", bars: true },
  { name: "Wind", key: "wind", convert: (kmh) => kmh / kmPerMile, unit: " mph" },
  { name: "Vis.", key: "visibility", convert: (km) => km / kmPerMile, unit: " mi", minimum: true, relevant: (value) => value <= .25 },
  { name: "AQI", key: "aqi", convert: (aqi) => aqi, unit: "", relevant: relevantAirQuality },
  { name: "Water", key: "water", convert: displayWeatherTemperature, temperatureUnit: true, range: true, relevant: () => true },
  { name: "Waves", key: "waves", convert: (m) => m / .3048, unit: " ft", precise: true, relevant: () => true },
  { name: "Precip", key: "observed-precip", convert: (mm) => mm / 25.4, unit: "″", bars: true },
];

const hasHourlyMetric = (hours, index) => Array.isArray(hours) && hours.some((row) => finite(row?.[index]));

export function temperatureReferenceLevels(lowF, highF) {
  return [0, 32, 100].filter((level) => level >= lowF - 5 && level <= highF + 5);
}

/** Round each scale in its display units without clipping or rounding the plotted samples. */
export function weatherChartScale(lo, hi, smallestStep = .001) {
  const spread = hi - lo;
  const rough = Math.max(spread > 0 ? spread / 2.6 : 1, smallestStep);
  const power = 10 ** Math.floor(Math.log10(rough));
  const interval = power * ([1, 2, 2.5, 5, 10].find((factor) => factor >= rough / power) ?? 10);
  const first = Math.floor(lo / interval + 1e-9);
  const last = Math.max(first + 1, Math.ceil(hi / interval - 1e-9));
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * interval).toPrecision(8)));
  return { low: ticks[0], high: ticks.at(-1), ticks };
}

const temperatureBands = ["#c8b6ff", "#8cd7ff", "#9fe8ca", "#ffd388", "#ff9c8f"];
const temperatureCuts = [0, 32, 64, 96];
let temperatureGradientSequence = 0;

export function temperatureLineColor(fahrenheit) {
  const band = fahrenheit < 0 ? 0 : fahrenheit < 32 ? 1 : fahrenheit < 64 ? 2 : fahrenheit <= 96 ? 3 : 4;
  return temperatureBands[band];
}

const lightEvents = [
  ["civilDawnAt", "First light", "dawn"], ["sunriseAt", "Sunrise", "rise"],
  ["sunsetAt", "Sunset", "set"], ["civilDuskAt", "Last light", "dusk"],
];

export function hourlyLightPlan(day, hours) {
  if (!day?.timezone || !day.date || !Object.hasOwn(day, "civilLightAtStart")) return null;
  const start = Date.parse(day.dayStartAt), end = Date.parse(day.dayEndAt);
  if (!finite(start) || !finite(end) || !(end > start)) return null;
  const span = (end - start) / 3_600_000;
  const useElapsed = span !== 24 && hours === span;
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: day.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const events = lightEvents.flatMap(([field, label, kind]) => {
    const utc = Date.parse(day[field]);
    if (!finite(utc) || utc < start || utc >= end) return [];
    const time = clock.format(new Date(utc));
    const [hour, minute] = time.split(":").map(Number);
    const at = useElapsed ? (utc - start) / (end - start) : (hour * 60 + minute) / 1440;
    return finite(at) ? [{ at, label, kind, time: (hour % 12 || 12) + ":" + String(minute).padStart(2, "0") + (hour < 12 ? "a" : "p") }] : [];
  }).sort((a, b) => a.at - b.at);
  let sun = day.sunUpAtStart, light = day.civilLightAtStart, from = 0;
  const bands = [];
  for (const event of [...events, { at: 1, kind: "end" }]) {
    if (event.at > from) bands.push({ from, to: event.at, tone: sun ? "day" : light ? "twilight" : "night" });
    if (event.kind === "rise") sun = true;
    if (event.kind === "set") sun = false;
    if (event.kind === "dawn") light = true;
    if (event.kind === "dusk") light = false;
    from = event.at;
  }
  return { events, bands };
}

export function hourTooltipText(index, hours, astronomy) {
  if (hours !== 24) {
    const start = Date.parse(astronomy?.dayStartAt);
    if (finite(start) && astronomy?.timezone) {
      try {
        return new Intl.DateTimeFormat("en-US", {
          timeZone: astronomy.timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short",
        }).format(new Date(start + index * 3_600_000));
      } catch { /* Fall back to the elapsed-hour axis. */ }
    }
    return "+" + index + " h since midnight";
  }
  return (index % 12 || 12) + ":00 " + (index < 12 ? "AM" : "PM");
}

export function hourlyReadingText(metric, value) {
  if (!finite(value)) return "—";
  if (metric.bars) {
    // Preserve light precipitation and distinguish a real zero from missing data.
    return (value > 0 && value < .001 ? "<0.001" : Number(value.toFixed(3))) + metric.unit;
  }
  const precision = metric.minimum || metric.precise ? 2 : 0;
  return Number(value.toFixed(precision)) + metric.unit;
}

function eventClockTime(index, hours, astronomy) {
  if (hours !== 24 && astronomy?.timezone && finite(Date.parse(astronomy.dayStartAt))) {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: astronomy.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(new Date(Date.parse(astronomy.dayStartAt) + index * 3_600_000));
    } catch { return undefined; }
  }
  return hours === 24 ? String(index).padStart(2, "0") + ":00" : undefined;
}

function bindHourlyCrosshair(chart, visible, plots, hours, astronomy, left, right, width) {
  const line = node("span", "weather-chart-crosshair");
  const band = node("span", "weather-chart-selection-band");
  const readout = node("div", "weather-chart-readout");
  const heading = node("strong");
  const readings = node("dl");
  const announced = node("span", "weather-chart-announcement");
  announced.setAttribute("role", "status");
  for (const element of [line, band, readout]) {
    element.setAttribute("aria-hidden", "true");
    element.hidden = true;
  }
  readout.append(heading, readings);
  const values = visible.map((metric) => {
    const value = node("dd");
    value.dataset.hourlyValue = metric.key;
    readings.append(node("dt", "", metric.name), value);
    return value;
  });
  chart.append(band, line, readout, announced);
  chart.tabIndex = 0;
  chart.setAttribute("aria-description", "Use arrow keys to inspect hours, Enter to pin, or Shift and arrow keys to select a range.");
  let selected = null, pointerSelection = null, locked = null;
  const clampHour = (index) => Math.max(0, Math.min(hours.length - 1, index));
  function hide() {
    selected = null;
    line.hidden = band.hidden = readout.hidden = true;
    delete chart.dataset.activeHour;
    announced.textContent = "";
  }
  function unlock() {
    locked = null;
    delete chart.dataset.lockedHour;
    delete chart.dataset.eventTime;
    delete chart.dataset.eventEndTime;
    hide();
  }
  function select(index, span = null, speak = false) {
    const startHour = span ? Math.min(span.start, span.end) : index;
    const endHour = span ? Math.max(span.start, span.end) : index;
    const range = startHour !== endHour;
    selected = index;
    chart.dataset.activeHour = String(index);
    const time = (hour) => hourTooltipText(hour, hours.length, astronomy);
    heading.textContent = range ? time(startHour) + "–" + time(endHour) : time(index);
    readings.hidden = range;
    if (!range) visible.forEach((metric, i) => (values[i].textContent = hourlyReadingText(metric, metric.values[index])));
    const chartBox = chart.getBoundingClientRect();
    const start = plots[0].getBoundingClientRect();
    const end = plots.at(-1).getBoundingClientRect();
    const at = (hour) => start.left - chartBox.left + ((left + hour * (right - left) / hours.length) / width) * start.width;
    const top = start.top - chartBox.top;
    const height = end.bottom - start.top;
    const x = at(endHour);
    line.style.left = x + "px";
    line.style.top = top + "px";
    line.style.height = height + "px";
    band.hidden = !range;
    if (range) {
      band.style.left = at(startHour) + "px";
      band.style.width = x - at(startHour) + "px";
      band.style.top = top + "px";
      band.style.height = height + "px";
    }
    line.hidden = readout.hidden = false;
    const tipWidth = readout.offsetWidth;
    const tipX = x + 10 + tipWidth <= chart.clientWidth ? x + 10 : at(startHour) - 10 - tipWidth;
    readout.style.left = Math.max(0, Math.min(chart.clientWidth - tipWidth, tipX)) + "px";
    readout.style.top = top + "px";
    if (speak) announced.textContent = heading.textContent + (range ? "" : ". " + visible.map((metric, i) =>
      metric.name + ": " + (finite(metric.values[index]) ? values[i].textContent : "no reading")).join(", "));
  }
  function lock(start, end, speak = false) {
    locked = { start, end };
    chart.dataset.lockedHour = String(start);
    const firstTime = eventClockTime(Math.min(start, end), hours.length, astronomy);
    const lastTime = eventClockTime(Math.max(start, end), hours.length, astronomy);
    if (firstTime) chart.dataset.eventTime = firstTime;
    else delete chart.dataset.eventTime;
    if (lastTime && lastTime > firstTime) chart.dataset.eventEndTime = lastTime;
    else delete chart.dataset.eventEndTime;
    if (preview?.contains(chart)) {
      clearTimeout(panelTimer);
      pinned = true;
      preview.setAttribute("data-preview-pinned", "");
    }
    select(end, locked, speak);
  }
  function hourAt(event, clip = false) {
    const start = plots[0].getBoundingClientRect();
    const end = plots.at(-1).getBoundingClientRect();
    const x = (event.clientX - start.left) * width / start.width;
    if (!finite(x) || (!clip && (x < left - 1 || x > right + 1 || event.clientY < start.top || event.clientY > end.bottom)))
      return null;
    return clampHour(Math.round((x - left) * hours.length / (right - left)));
  }
  chart.addEventListener("pointermove", (event) => {
    if (pointerSelection?.id === event.pointerId) {
      const hour = hourAt(event, true);
      if (hour !== null && hour !== selected) select(hour, { start: pointerSelection.start, end: hour });
    } else if (!locked && event.pointerType !== "touch") {
      const hour = hourAt(event);
      if (hour === null) hide();
      else if (hour !== selected) select(hour);
    }
  });
  chart.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || pointerSelection) return;
    const hour = hourAt(event);
    if (hour === null) return;
    if (event.pointerType !== "touch") event.preventDefault();
    chart.setPointerCapture(event.pointerId);
    pointerSelection = { id: event.pointerId, start: hour };
    select(hour);
  });
  chart.addEventListener("pointerup", (event) => {
    if (pointerSelection?.id !== event.pointerId) return;
    const { start } = pointerSelection;
    pointerSelection = null;
    lock(start, hourAt(event, true) ?? start);
  });
  const cancelSelection = (event) => {
    if (pointerSelection?.id !== event.pointerId) return;
    pointerSelection = null;
    if (locked) select(locked.end, locked);
    else hide();
  };
  chart.addEventListener("pointercancel", cancelSelection);
  chart.addEventListener("lostpointercapture", cancelSelection);
  chart.addEventListener("pointerleave", () => { if (!locked && !pointerSelection) hide(); });
  chart.addEventListener("blur", () => { if (!locked && !pointerSelection) hide(); });
  chart.addEventListener("keydown", (event) => {
    const next = event.key === "ArrowLeft" ? (selected ?? 0) - 1
      : event.key === "ArrowRight" ? (selected ?? -1) + 1
      : event.key === "Home" ? 0 : event.key === "End" ? hours.length - 1 : null;
    if (event.key === "Enter" && selected !== null) {
      event.preventDefault();
      lock(selected, selected, true);
    } else if (event.key === "Escape" && locked) {
      event.preventDefault();
      event.stopPropagation();
      unlock();
    } else if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) lock(locked?.start ?? selected ?? clampHour(next), clampHour(next), true);
      else if (locked) lock(clampHour(next), clampHour(next), true);
      else select(clampHour(next), null, true);
    }
  });
}

/** Keep station readings and future predictions distinct, with gaps where records are missing. */
export function todayWeatherTimeline(forecast, report, date, timezone, instant = new Date()) {
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const local = clock.format(instant);
  const nowHour = Number(local.slice(11, 13)) + Number(local.slice(14, 16)) / 60;
  const actual = new Map();
  const repeated = new Set();
  for (const [index, time] of (report?.anchors ?? []).entries()) {
    const stamp = Date.parse(time);
    if (!finite(stamp) || stamp + 3_600_000 > +instant) continue;
    const point = clock.format(stamp);
    if (!point.startsWith(date)) continue;
    const hour = Number(point.slice(11, 13));
    if (actual.has(hour)) repeated.add(hour);
    actual.set(hour, report.actualHours?.[index]);
  }
  const hourly = Array.from({ length: 24 }, (_, hour) =>
    hour < nowHour ? (repeated.has(hour) ? null : actual.get(hour) ?? null) : forecast?.[hour] ?? null);
  return {
    hourly, nowHour,
    hasReadings: hourly.some((row, hour) => hour < nowHour && row?.some(finite)),
  };
}

function hourlyChart(hours, observed = false, astronomy, requested, timeline) {
  if (!chartMetrics.some((_, index) => hasHourlyMetric(hours, index)))
    return node("p", "weather-preview-missing", "No hourly data");
  const visible = chartMetrics.flatMap((metric, index) => {
    if (requested && metric.key !== requested && !(requested === "rain" && metric.key === "observed-precip")) return [];
    const values = hours.map((row) => finite(row?.[index]) ? metric.convert(row[index]) : null);
    const present = values.filter(finite);
    return present.some(metric.relevant ?? ((value) => index === 0 || value > 0)) ? [{ ...metric, unit: metric.temperatureUnit ? "°" + weatherTemperatureSuffix() : metric.unit, values, present }] : [];
  });
  if (!visible.length) return null;
  const chart = node("div", "weather-preview-chart");
  const split = timeline?.nowHour;
  const live = finite(split);
  chart.setAttribute("role", "group");
  const description = "Hourly " + (live ? "readings and forecast, separated by Now" : observed ? "station observations" : "forecast") +
    (hours.length === 24 ? " in local time." : " in elapsed hours since local midnight.");
  chart.setAttribute("aria-label", description + (live
    ? " Readings are measured; dashed predictions begin after Now."
    : observed ? " Precipitation is liquid equivalent." : " Snow shows falling snow, not accumulation."));
  const svg = (tag, attrs) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    return element;
  };
  // Match the available CSS plot width so tick labels keep their proportions in wider cards.
  const viewport = window.visualViewport?.width ?? window.innerWidth;
  const plotWidth = Math.max(125, Math.min(500, viewport - 18) - 115);
  const plotLeft = 32, plotRight = plotWidth - 2;
  const x = (i) => plotLeft + i * (plotRight - plotLeft) / hours.length;
  const light = hourlyLightPlan(astronomy, hours.length);
  const ticks = [0, 4, 8, 12, 16, 20, hours.length];
  const plots = [];
  for (const { name, key, unit, range, bars, minimum, precise, values, present } of visible) {
    const temperature = key === "temperature";
    const lo = range ? Math.min(...present) : 0;
    const hi = Math.max(...present);
    const useCelsius = readWeatherUnits().temperature === "c";
    const levels = !temperature ? [] : useCelsius
      ? [-20, 0, 20, 40].filter(level => level >= lo - 3 && level <= hi + 3)
      : temperatureReferenceLevels(lo, hi);
    const displayTemperatureLineColor = value => temperatureLineColor(useCelsius ? value * 1.8 + 32 : value);
    const height = temperature ? 63 : 49;
    const margin = 8;
    const scale = temperature ? null : weatherChartScale(lo, hi, bars || minimum ? .001 : .1);
    const chartLow = scale?.low ?? Math.min(lo, ...levels);
    const chartHigh = scale?.high ?? Math.max(hi, ...levels);
    const bottom = height - margin;
    const y = (value) => chartHigh === chartLow ? height / 2
      : bottom - (bottom - margin) * (value - chartLow) / (chartHigh - chartLow);
    const row = node("div", "weather-chart-row");
    row.dataset.hourlyMetric = key;
    row.append(node("span", "weather-chart-label", name));
    const plot = svg("svg", { viewBox: `0 0 ${plotWidth} ${height}`, preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" });
    plot.style.height = height + "px";
    plots.push(plot);
    if (light) for (const { from, to, tone } of light.bands) {
      plot.append(svg("rect", { x: x(from * hours.length), y: margin,
        width: (to - from) * (plotRight - plotLeft), height: bottom - margin, "data-chart-light": tone }));
    }
    plot.append(svg("path", { d: `M${plotLeft} ${margin}V${bottom}H${plotRight}`, class: "weather-chart-guide" }));
    for (let hour = 1; hour < hours.length; hour++) {
      plot.append(svg("path", {
        d: `M${x(hour)} ${margin}V${bottom}`, "data-hour-guide": hour,
        class: hour % 2 === 0 ? "weather-chart-two-hour-guide" : "weather-chart-one-hour-guide",
      }));
    }
    if (scale) {
      for (const tick of scale.ticks) {
        const at = y(tick);
        plot.append(svg("path", { d: `M${plotLeft - 3} ${at}H${plotRight}`, class: "weather-chart-scale-line" }));
        const label = svg("text", { x: plotLeft - 3, y: at, "text-anchor": "end", "dominant-baseline": "central",
          class: "weather-chart-scale-label", "data-y-tick": tick });
        label.textContent = String(tick);
        plot.append(label);
      }
    }
    if (temperature) {
      // Keep these as visual guides only; the freezing/extreme references carry text.
      const firstMinor = Math.max(-200, Math.ceil(chartLow / 10) * 10);
      const lastMinor = Math.min(250, chartHigh);
      for (let level = firstMinor; level <= lastMinor; level += 10) {
        if (levels.includes(level)) continue;
        const at = y(level);
        plot.append(svg("path", { d: `M${plotLeft} ${at}H${plotRight}`, class: "weather-chart-temperature-minor",
          "data-temperature-minor": level }));
      }
    }
    for (const level of levels) {
      const at = y(level);
      plot.append(svg("path", { d: `M${plotLeft - 3} ${at}H${plotRight}`, class: "weather-chart-temperature-reference" }));
    }
    row.append(plot);
    if (light) for (const event of light.events) {
      const at = x(event.at * hours.length);
      plot.append(svg("path", { d: `M${at} ${margin - 1}V${bottom + 1}`, "data-chart-light-event": event.kind }));
    }
    let temperatureStroke;
    if (temperature) {
      temperatureStroke = displayTemperatureLineColor(lo);
      if (hi > lo) {
        const id = "hourly-temperature-" + ++temperatureGradientSequence;
        const defs = svg("defs", {});
        const gradient = svg("linearGradient", {
          id, "data-temperature-colors": "", gradientUnits: "userSpaceOnUse", x1: 0, y1: margin, x2: 0, y2: bottom,
        });
        const stop = (offset, color) => gradient.append(svg("stop", { offset, "stop-color": color }));
        stop(0, displayTemperatureLineColor(chartHigh));
        for (let i = temperatureCuts.length - 1; i >= 0; i--) {
          const cut = useCelsius ? (temperatureCuts[i] - 32) / 1.8 : temperatureCuts[i];
          if (cut < chartLow || cut > chartHigh) continue;
          const offset = (chartHigh - cut) / (chartHigh - chartLow);
          stop(offset, temperatureBands[i + 1]);
          stop(offset, temperatureBands[i]);
        }
        stop(1, displayTemperatureLineColor(chartLow));
        defs.append(gradient);
        plot.prepend(defs);
        temperatureStroke = `url(#${id})`;
      }
    }
    if (bars) {
      const width = .67 * (plotRight - plotLeft) / hours.length;
      values.forEach((value, index) => {
        if (value === null) return;
        plot.append(svg("rect", { x: x(index + .5) - width / 2, y: value > 0 ? y(value) : bottom, width, height: Math.max(1, bottom + 1 - y(value)), rx: .85, opacity: value === 0 ? .3 : 1, ...(live ? { "data-hour-series": index < split ? "reading" : "forecast" } : {}) }));
      });
    } else {
      const series = live ? ["reading", "forecast"] : [null];
      for (const kind of series) {
        const includes = (i) => values[i] != null &&
          (!kind || (i < split ? "reading" : "forecast") === kind);
        let d = "";
        values.forEach((value, i) => {
          if (!includes(i)) return;
          const start = !includes(i - 1);
          d += (start ? "M" : "L") + x(i) + " " + y(value);
          if (start && !includes(i + 1)) {
            const dot = svg("circle", { cx: x(i), cy: y(value), r: 1.6, ...(kind ? { "data-hour-series": kind } : {}) });
            if (temperature) dot.style.fill = displayTemperatureLineColor(value);
            plot.append(dot);
          }
        });
        if (!d) continue;
        const line = svg("path", { d, class: "weather-chart-line", ...(kind ? { "data-hour-series": kind } : {}) });
        if (temperatureStroke) line.style.stroke = temperatureStroke;
        plot.append(line);
      }
    }
    if (live) plot.append(svg("path", { d: `M${x(split)} ${margin}V${bottom}`, "data-chart-now": "" }));
    const raw = minimum ? Math.min(...present) : hi;
    const shown = minimum || precise || bars ? Number(raw.toFixed(2)) : Math.round(raw);
    const value = range ? (Math.round(lo) === shown ? shown : Math.round(lo) + "–" + shown) + unit
      : (raw > 0 && shown === 0 ? "<0.01" : shown) + unit;
    const coverage = present.length === hours.length ? "" : ", " + present.length + " of " + hours.length + " hours";
    if (temperature) {
      for (const [key, extreme] of hi === lo ? [["max", hi]] : [["max", hi], ["min", lo]]) {
        const dot = svg("circle", { cx: x(values.indexOf(extreme)), cy: y(extreme), r: 2.6,
          class: "weather-chart-extreme", "data-temperature-extreme": key });
        dot.style.fill = displayTemperatureLineColor(extreme);
        plot.append(dot);
      }
      for (const level of levels) {
        const label = svg("text", { x: plotLeft - 3, y: y(level), "text-anchor": "end", "dominant-baseline": "central",
          class: "weather-chart-temperature-label", "data-temperature-reference": level });
        label.textContent = level + "°";
        plot.append(label);
      }
      const extremes = node("span", "weather-chart-value weather-chart-extremes");
      const high = Math.round(hi) + unit, low = Math.round(lo) + unit;
      extremes.style.height = height + "px";
      let hiY = y(hi), loY = y(lo);
      if (low !== high && loY - hiY < 13) {
        const center = Math.min(height - 13, Math.max(13, (hiY + loY) / 2));
        hiY = center - 6.5;
        loY = center + 6.5;
      }
      const highLabel = node("strong", "weather-chart-high", high);
      highLabel.style.top = hiY + "px";
      highLabel.style.color = displayTemperatureLineColor(hi);
      extremes.append(highLabel);
      if (low !== high) {
        const lowLabel = node("span", "weather-chart-low", low);
        lowLabel.style.top = loY + "px";
        lowLabel.style.color = displayTemperatureLineColor(lo);
        extremes.append(lowLabel);
      }
      row.append(extremes);
      row.setAttribute("aria-label", "Temperature: max " + high + ", min " + low + coverage +
        (levels.length ? ". Reference lines: " + levels.map((level) => level + unit).join(", ") : ""));
    } else {
      row.append(node("span", "weather-chart-value", value));
      row.setAttribute("aria-label", name + (range ? " range: " : minimum ? " minimum: " : " peak: ") + value + coverage);
    }
    chart.append(row);
  }
  const axis = node("div", "weather-chart-axis");
  axis.setAttribute("aria-hidden", "true");
  for (const h of ticks) {
    if (live && Math.abs(h - split) < 1.2) continue;
    const label = h === 0 || h === hours.length ? "12a"
      : hours.length === 24 ? (h % 12 || 12) + (h < 12 ? "a" : "p") : "+" + h;
    const tick = node("span", null, label);
    tick.style.left = 100 * x(h) / plotWidth + "%";
    axis.append(tick);
  }
  if (live) {
    const marker = node("span", "weather-chart-now-label", "Now");
    marker.style.left = 100 * x(split) / plotWidth + "%";
    marker.style.transform = split < 1 ? "none" : split > hours.length - 1 ? "translateX(-100%)" : "translateX(-50%)";
    axis.append(marker);
  }
  chart.append(axis);
  if (light?.events.length) {
    const key = node("div", "weather-chart-light-key");
    for (const { label, time, kind } of light.events) {
      const marker = node("span");
      marker.dataset.lightKey = kind;
      marker.append(node("span", null, label), node("strong", null, time));
      key.append(marker);
    }
    chart.append(key);
  }
  bindHourlyCrosshair(chart, visible, plots, hours, astronomy, plotLeft, plotRight, plotWidth);
  return chart;
}

function stationTemperatureIcon() {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 48 48");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("data-station-temperature-icon", "");
  const thermometer = document.createElementNS(icon.namespaceURI, "path");
  thermometer.setAttribute("d", "M21 27V13a3 3 0 0 1 6 0v14a6 6 0 1 1-6 0ZM24 18v12m5-14h4m-4 5h3");
  thermometer.setAttribute("stroke", "#c6ddf1");
  thermometer.setAttribute("stroke-width", "2.2");
  thermometer.setAttribute("stroke-linecap", "round");
  thermometer.setAttribute("fill", "none");
  icon.append(thermometer);
  return icon;
}

let createWeatherEvent;
export function setWeatherPreviewEventHandler(handler) { createWeatherEvent = handler; }

let snowExplanationId = 0;

function snowExplanation(day, source) {
  const note = node("div", "weather-preview-snow-explanation");
  note.id = "weather-snow-explanation-" + ++snowExplanationId;
  note.hidden = true;
  const controls = [];
  for (const [term, description] of [
    ["Snowfall", "How much fresh snow is forecast to fall during this period, whether it sticks or melts."],
    ["Snowpack", "Total snow depth on the ground, including older snow. Depth change compares the start and end; it is not a second fresh-snow total."],
  ]) {
    const line = node("p");
    line.append(node("strong", null, term + ": "), document.createTextNode(description));
    note.append(line);
  }
  if (day?.snowpack?.changeMm > 0 && finite(day.snowfallCm) &&
      day.snowpack.changeMm / 25.4 - day.snowfallCm / 2.54 >= .1) {
    note.append(node("p", null, "Here the model predicts more snowpack growth than falling snow. Treat the two estimates separately."));
  }
  if (/open.meteo/i.test(source ?? day?.source ?? "")) {
    note.append(node("p", null, "For some models, Open-Meteo converts the water in falling snow at a fixed 7:1 ratio. Ground depth comes from a separate forecast field."));
  }
  const bind = (button, name, value) => {
    button.type = "button";
    button.dataset.snowMetric = name;
    button.setAttribute("aria-label", name + ": " + value + ". Explain snowfall and snowpack");
    button.setAttribute("aria-controls", note.id);
    button.setAttribute("aria-expanded", "false");
    controls.push(button);
    button.onclick = () => {
      note.hidden = !note.hidden;
      for (const control of controls) control.setAttribute("aria-expanded", String(!note.hidden));
      if (preview?.contains(button)) locatePanel();
    };
  };
  return { bind, note };
}

export function renderWeatherPreview(model) {
  const { day, date, label, source, missing } = model;
  const title = node("div", "weather-preview-head");
  const dateBlock = node("div");
  dateBlock.append(
    node("strong", "weather-preview-date", dateText(date, { weekday: "long", month: "short", day: "numeric" })),
    node("span", "weather-preview-kind", label),
  );
  title.append(dateBlock);

  const key = conditionKey(day);
  const known = Object.hasOwn(weatherIconLabels, key);
  if (known || day?.denseFog || relevantAirQuality(day?.airQualityIndex) || finite(day?.waveHeightM) || finite(day?.waterTemperatureC)) {
    const icon = weatherIcon(homeForecastIconReading(day), "us");
    icon.querySelector("title")?.remove();
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("weather-preview-icon");
    if (icon.querySelector("[data-mixed-precipitation], [data-air-quality], [data-marine]")) fitForecastIcon(icon, day);
    title.append(icon);
  } else if (day?.observed && finite(day.temperature)) {
    const icon = stationTemperatureIcon();
    icon.classList.add("weather-preview-icon");
    title.append(icon);
  }

  const explainSnow = !missing && !model.chartOnly &&
    (hasSnow(day) || day?.snowAccumulationMm > 0 || day?.snowpack?.startMm > 0 || day?.snowpack?.endMm > 0)
    ? snowExplanation(day, source) : null;

  const addEvent = createWeatherEvent && /^\d{4}-\d{2}-\d{2}$/.test(date ?? "")
    ? node("button", "weather-preview-calendar") : null;
  let chart = null;
  if (addEvent) {
    addEvent.type = "button";
    addEvent.setAttribute("aria-label", "Create calendar event");
    addEvent.title = "Create calendar event";
    addEvent.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="14" rx="3"/><path d="M4 10h16M8 4v4m8-4v4m-6 7h4m-2-2v4"/></svg>';
    title.append(addEvent);
    addEvent.onclick = () => {
      const time = chart?.dataset.eventTime ?? model.eventTime;
      const endTime = chart?.hasAttribute("data-locked-hour") ? chart.dataset.eventEndTime : model.eventEndTime;
      if (preview?.contains(addEvent)) close();
      addEvent.closest("dialog")?.close();
      createWeatherEvent({ date, ...(time ? { time } : {}), ...(endTime ? { endTime } : {}), ...(model.eventPlace ? { place: model.eventPlace } : {}) });
    };
  }
  if (missing) return [title, node("p", "weather-preview-missing", missing)];

  const data = node("div", "weather-preview-stats");
  const display = (name, value, modifier = "", description = "", snow = false) => {
    const interactive = snow && explainSnow;
    const metric = node(interactive ? "button" : "div", "weather-preview-stat" +
      (modifier ? " " + modifier : "") + (interactive ? " weather-preview-snow-info" : ""));
    const reading = node("strong", null, value);
    if (interactive) explainSnow.bind(metric, name, value);
    else if (description) metric.setAttribute("aria-label", description);
    metric.append(node("span", null, name), reading);
    data.append(metric);
  };
  if (finite(day?.temperature)) display("Current", temp(day.temperature), "weather-high");
  if (finite(day?.apparentTemperature)) display("Feels like", temp(day.apparentTemperature));
  if (finite(day?.high)) display(model.temperatureOnly ? "Temp." : "High", temp(day.high), "weather-high");
  if (finite(day?.low)) display("Low", temp(day.low), "weather-low");
  for (const { kind, label, mm, digits } of weatherAmounts(day)) {
    if (kind === "snow" && day?.snowpack) continue;
    const amount = amountText(mm, digits) + " in";
    display(kind === "snow" ? "Snowpack gain" : label, amount, "", label + ": " + amount, kind === "snow");
  }
  if (finite(day?.snowfallCm) && (day.snowfallCm > 0 || hasSnow(day) || day.snowpack?.changeMm > 0))
    display("Snowfall", amountText(day.snowfallCm * 10, 1) + " in", "", "Forecast falling snow in this period", true);
  if (day?.snowpack && (hasSnow(day) || day.snowpack.startMm > 0 || day.snowpack.endMm > 0)) {
    const { startMm, endMm, changeMm } = day.snowpack;
    display("Snowpack", amountText(startMm, 1) + " → " + amountText(endMm, 1) + " in", "",
      "Forecast ground depth at the start and end of this period", true);
    const depthChange = (changeMm < 0 ? "−" : changeMm > 0 ? "+" : "") + amountText(Math.abs(changeMm), 1) + " in";
    display("Depth change", depthChange, "", "", true);
  } else if (!finite(day?.snowAccumulationMm) && hasSnow(day)) display("Snowpack", "—", "", "Forecast ground depth unavailable", true);
  if (finite(wind(day))) display(day?.kind === "current" || day?.expectedHours === 1 ? "Wind" : "Max wind", mph(wind(day)) + " mph");
  if (finite(gust(day))) display("Gusts", mph(gust(day)) + " mph");
  if (finite(day?.precipitationProbability)) display("Precip. chance", Math.round(day.precipitationProbability) + "%");
  if (finite(cloud(day))) display("Cloud", Math.round(cloud(day)) + "%");

  const output = [title];
  if (known) {
    const precip = forecastPrecipitation(day);
    const label = precip.rain && precip.snow && !precip.thunder && !precip.ice ? "Rain & snow" : weatherIconLabels[key];
    output.push(node("p", "weather-preview-condition", (day.denseFog ? key === "fog" ? "Dense fog" : label + " · Dense fog" : label) + (day.estimatedSky || (day.kind === "station" && !day.denseFog) ? " · estimated sky" : "")));
  }
  if (data.childElementCount && !model.chartOnly) output.push(data);
  if (explainSnow) output.push(explainSnow.note);
  chart = model.showHourly ? hourlyChart(model.hourly, day?.kind === "station" || day?.observed, model.astronomy, model.metric, model.timeline) : null;
  if (model.timeline) output.push(node("p", "weather-preview-series-key",
    model.readingsLoading ? "Loading readings · Forecast after Now"
      : model.timeline.hasReadings ? "Solid: readings · Dashed: forecast"
      : "Readings unavailable · Forecast after Now"));
  if (chart) output.push(chart);
  else if (model.chartOnly) output.push(node("p", "weather-preview-missing", "No " + (model.metric ?? "weather") + " series to plot."));
  const windows = validStormWindows(day).filter(({ kind }) => !model.showHourly ||
    !(kind === "rain" && hasHourlyMetric(model.hourly, 1) || kind === "snow" && hasHourlyMetric(model.hourly, 2)));
  if (!model.chartOnly && windows.length) {
    const timing = node("div", "weather-preview-timing");
    for (const w of windows) {
      const line = node("div");
      line.append(node("span", null, stormTypes[w.kind]), node("strong", null, w.starts + "–" + w.ends));
      timing.append(line);
    }
    output.push(timing);
  }
  const provenance = [source, day?.airSource, day?.marineSource].filter(Boolean);
  if (provenance.length || day?.sourceUrl) {
    const footer = node("footer", "weather-preview-source", provenance.join(" · "));
    if (typeof day?.sourceUrl === "string") {
      try {
        const url = new URL(day.sourceUrl);
        if (url.protocol === "https:" && !url.username && !url.password) {
          const link = node("a", "", "Open source");
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          footer.append(document.createTextNode(provenance.length ? " · " : ""), link);
        }
      } catch { /* A missing permalink does not invalidate the captured forecast. */ }
    }
    output.push(footer);
  }
  return output;
}

let preview, panelTimer, lightTimer, serial, pinned, seen, pointer, blockedAt;
let readPreviewLight;
export function setWeatherPreviewLightReader(read) { readPreviewLight = read; }
const models = new WeakMap();
let seenModel;
function close() {
  clearTimeout(panelTimer);
  clearTimeout(lightTimer);
  if (!preview) return;
  seen?.removeAttribute("aria-describedby");
  seen?.removeAttribute("data-preview-open");
  seen = null;
  seenModel = null;
  pinned = false;
  preview.hidden = true;
}

function dismissLater() {
  if (pinned) return;
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => {
    if (!preview?.contains(document.activeElement)) close();
  }, 320);
}

function locatePanel() {
  if (!seen?.isConnected || preview.hidden) {
    close();
    return;
  }
  const a = seen.getBoundingClientRect();
  const frame = seen.closest("#home-day-track, .home-period-scroller");
  const rail = frame?.getBoundingClientRect();
  const vw = window.visualViewport?.width ?? window.innerWidth;
  const vh = window.visualViewport?.height ?? window.innerHeight;
  const x0 = window.visualViewport?.offsetLeft ?? 0;
  const y0 = window.visualViewport?.offsetTop ?? 0;
  const y1 = Math.min(y0 + vh, document.querySelector(".home-composer-dock")?.getBoundingClientRect().top ?? Infinity);
  const margin = 9;
  if (a.right < (rail?.left ?? x0) || a.left > (rail?.right ?? x0 + vw) || a.bottom < y0 || a.top > y1) {
    close();
    return;
  }
  preview.style.maxWidth = Math.max(1, vw - margin * 2) + "px";
  preview.style.maxHeight = Math.max(1, y1 - y0 - margin * 2) + "px";
  const bounds = preview.getBoundingClientRect();
  const clamp = (x, min, max) => Math.min(Math.max(min, max), Math.max(min, x));
  const roomRight = x0 + vw - a.right;
  const roomLeft = a.left - x0;
  const roomAbove = a.top - y0;
  const roomBelow = y1 - a.bottom;
  let left, top;
  const comfort = bounds.width + margin * 2;
  if (roomRight >= comfort || roomLeft >= comfort) {
    left = roomRight >= comfort ? a.right + margin : a.left - margin - bounds.width;
    top = a.top + a.height / 2 - bounds.height / 2;
  } else {
    left = a.left + a.width / 2 - bounds.width / 2;
    top = roomBelow >= bounds.height + margin || roomBelow >= roomAbove ? a.bottom + margin : a.top - bounds.height - margin;
  }
  preview.style.left = clamp(left, x0 + margin, x0 + vw - bounds.width - margin) + "px";
  preview.style.top = clamp(top, y0 + margin, y1 - bounds.height - margin) + "px";
}

function ensure() {
  if (preview) return;
  preview = node("aside", "weather-cell-preview");
  preview.id = "weather-cell-preview";
  preview.setAttribute("role", "tooltip");
  preview.hidden = true;
  document.body.append(preview);
  preview.addEventListener("pointerenter", () => clearTimeout(panelTimer));
  preview.addEventListener("pointerleave", dismissLater);
  preview.addEventListener("focusin", () => clearTimeout(panelTimer));
  preview.addEventListener("focusout", (event) => { if (!preview.contains(event.relatedTarget)) dismissLater(); });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (seen && !models.has(event.target.closest?.("[data-weather-preview]")) && !preview.contains(event.target)) close();
    },
    true,
  );
  document.addEventListener(
    "pointermove",
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (blockedAt && Math.hypot(pointer.x - blockedAt.x, pointer.y - blockedAt.y) > 2) blockedAt = null;
    },
    { passive: true },
  );
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && seen) {
      blockedAt = pointer;
      event.preventDefault();
      if (preview.contains(document.activeElement)) seen.focus({ preventScroll: true });
      close();
    }
  });
  window.addEventListener("resize", () => {
    if (seen) locatePanel();
  });
  window.addEventListener(
    "scroll",
    () => {
      if (seen) locatePanel();
    },
    { capture: true, passive: true },
  );
  window.visualViewport?.addEventListener("resize", () => {
    if (seen) locatePanel();
  });
}

function show(anchor, retain = false) {
  clearTimeout(panelTimer);
  ensure();
  if (seen !== anchor) {
    close();
    seen = anchor;
    anchor.setAttribute("aria-describedby", preview.id);
    anchor.setAttribute("data-preview-open", "");
    const model = seenModel = models.get(anchor)();
    preview.toggleAttribute("data-annual-preview", Boolean(model.annual));
    preview.replaceChildren(...renderWeatherPreview(model));
    preview.hidden = false;
    if (readPreviewLight && model.showHourly && model.hourly?.length && !model.astronomy) {
      lightTimer = setTimeout(() => {
        if (seen !== anchor || preview.hidden) return;
        const currentModel = model;
        void readPreviewLight(currentModel.date).then((astronomy) => {
          if (!astronomy || astronomy.date !== currentModel.date) return;
          currentModel.astronomy = astronomy;
          if (seen !== anchor || seenModel !== currentModel || preview.hidden) return;
          const chart = preview.querySelector(".weather-preview-chart");
          const refresh = () => {
            if (seen !== anchor || seenModel !== currentModel || preview.hidden) return;
            preview.replaceChildren(...renderWeatherPreview(currentModel));
            locatePanel();
          };
          if (chart?.hasAttribute("data-locked-hour")) return;
          if (chart?.hasAttribute("data-active-hour") || chart === document.activeElement) {
            chart.addEventListener("pointerleave", () => { if (chart !== document.activeElement && !chart.hasAttribute("data-locked-hour")) refresh(); }, { once: true });
            chart.addEventListener("blur", () => { if (!chart.hasAttribute("data-locked-hour")) refresh(); }, { once: true });
          } else refresh();
        }).catch(() => {});
      }, 65);
    }
  }
  if (retain) pinned = true;
  preview.toggleAttribute("data-preview-pinned", pinned);
  locatePanel();
  const handle = (serial = (serial ?? 0) + 1);
  requestAnimationFrame(() => {
    if (serial === handle && seen) locatePanel();
  });
}

let detailDialog;

export function openWeatherDetails(model, anchor) {
  close();
  detailDialog?.close();
  const dialog = detailDialog = node("dialog", "weather-cell-preview weather-detail-dialog");
  dialog.setAttribute("aria-label", model.label + " · " + dateText(model.date));
  const button = node("button", "weather-preview-calendar weather-detail-close", "×");
  button.type = "button";
  button.setAttribute("aria-label", "Close weather details");
  button.autofocus = true;
  button.onclick = () => dialog.close();
  const content = node("div");
  const paint = (detail) => {
    const hadChartFocus = content.querySelector(".weather-preview-chart") === document.activeElement;
    const hadInfoFocus = content.contains(document.activeElement) && document.activeElement.dataset.snowMetric;
    const wasExplaining = !!content.querySelector('.weather-preview-snow-info[aria-expanded="true"]');
    const parts = renderWeatherPreview(detail);
    parts[0].append(button);
    content.replaceChildren(...parts);
    const controls = [...content.querySelectorAll(".weather-preview-snow-info")];
    if (wasExplaining) controls[0]?.click();
    if (hadInfoFocus) controls.find((button) => button.dataset.snowMetric === hadInfoFocus)?.focus({ preventScroll: true });
    if (hadChartFocus) content.querySelector(".weather-preview-chart")?.focus({ preventScroll: true });
  };
  paint(model);
  dialog.append(content);
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (detailDialog !== dialog) return;
    detailDialog = undefined;
    if (anchor?.isConnected) anchor.focus({ preventScroll: true });
  }, { once: true });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog || !event.isTrusted) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
      dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  if (model.loadTimeline) {
    void model.loadTimeline().then((timeline) => {
      if (dialog.open) paint({ ...model, readingsLoading: false, timeline, hourly: timeline.hourly });
    }, () => {
      if (dialog.open) paint({ ...model, readingsLoading: false });
    });
  }
}

export function bindWeatherPreview(anchor, model, { tap = true, enabled = () => true } = {}) {
  models.set(anchor, typeof model === "function" ? model : () => model);
  anchor.dataset.weatherPreview = "";
  anchor.addEventListener("pointerenter", (event) => {
    if (
      event.pointerType !== "touch" &&
      enabled() &&
      !pinned &&
      !(blockedAt && Math.hypot(event.clientX - blockedAt.x, event.clientY - blockedAt.y) <= 2)
    )
      show(anchor);
  });
  anchor.addEventListener("pointerleave", dismissLater);
  anchor.addEventListener("focus", () => {
    if (enabled() && anchor.matches(":focus-visible")) show(anchor);
  });
  anchor.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" || seen !== anchor) return;
    const chart = preview?.querySelector(".weather-preview-chart");
    if (!chart) return;
    event.preventDefault();
    chart.focus({ preventScroll: true });
  });
  anchor.addEventListener("blur", () => {
    if (seen === anchor && !pinned) dismissLater();
  });
  anchor.addEventListener("click", () => {
    if (!tap || !enabled() || (seen === anchor && pinned)) close();
    else show(anchor, true);
  });
}

export function dismissWeatherPreviewWithin(container) {
  if (seen && container.contains(seen)) close();
}

export function fitForecastIcon(icon, day) {
  if (icon.querySelector("[data-air-quality]")) return; // Keep the corner dot inside the icon.
  if (icon.querySelector("[data-mixed-precipitation]")) {
    icon.setAttribute("viewBox", icon.querySelector("[data-wind-flow], [data-wind-compass], [data-marine]") || day.hazard
      ? "0 3 48 43" : "1 6 46 34");
    return;
  }
  if (icon.querySelector("[data-wind-flow][data-wind-placement='cloud-edge']")) {
    icon.setAttribute("viewBox", "0 3 48 38");
    return;
  }
  // Clear skies can zoom in without cropping surrounding weather marks.
  const simple = !icon.querySelector("[data-wind-flow], [data-precipitation-band], [data-air-quality]") && !day.hazard;
  const key = conditionKey(day);
  icon.setAttribute("viewBox", simple && key === "clear" ? "8 5 32 33" : simple && key === "night" ? "9 7 36 32" : "2 4 44 42");
}

export function forecastCellMark(day) {
  const cell = node("span", "revision-cell-mark");
  cell.setAttribute("aria-hidden", "true");
  const key = conditionKey(day);
  if (Object.hasOwn(weatherIconLabels, key) || day?.denseFog || relevantAirQuality(day?.airQualityIndex) || finite(day?.waveHeightM) || finite(day?.waterTemperatureC)) {
    const icon = weatherIcon(homeForecastIconReading(day), "us");
    fitForecastIcon(icon, day);
    icon.querySelector("title")?.remove();
    icon.setAttribute("aria-hidden", "true");
    cell.append(icon);
  } else if (day?.observed && finite(day.temperature)) cell.append(stationTemperatureIcon());
  const temps = node("span", "revision-cell-temperatures");
  const mainTemperature = day?.temperature ?? day?.high;
  for (const [tag, temperature] of [
    ["strong", mainTemperature],
    ["span", day?.low],
  ]) {
    if (!finite(temperature)) continue;
    const element = node(tag, null, (day?.temperatureEstimated ? "≈" : "") + temp(temperature));
    temps.append(element);
  }
  if (temps.childElementCount) cell.append(temps);
  const amounts = weatherAmountMark(day);
  const wind = forecastCellWind(day);
  if (amounts || wind) {
    const footer = node("span", "revision-cell-footer");
    if (amounts) footer.append(amounts);
    if (wind) {
      const line = node("span", "revision-cell-wind");
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 16 12");
      icon.setAttribute("focusable", "false");
      const path = document.createElementNS(icon.namespaceURI, "path");
      path.setAttribute("d", "M1 3h9c2.4 0 2.4-2.4.9-2.4M1 6h13c2 0 2.1 2.4.3 2.4M2 9h7c2.1 0 2.4 2.5.5 2.5");
      icon.append(path);
      line.append(icon, node("span", null, String(wind.wind)));
      if (wind.gust !== null) line.append(node("span", "revision-cell-gust", "/" + wind.gust));
      footer.append(line);
    }
    cell.append(footer);
  }
  if (!cell.childElementCount) cell.append(node("span", "revision-cell-empty", "–"));
  return cell;
}

// Forecast data can arrive while a preview is open. Keep the same date/lead active when a cell is repainted.
export function repaintWeatherPreview(container, replace) {
  const previous = seen && container.contains(seen) ? { key: seen.dataset.historyCell, pinned } : null;
  if (previous) close();
  replace();
  if (previous?.key) {
    const anchor = [...container.querySelectorAll("[data-history-cell]")].find((el) => el.dataset.historyCell === previous.key);
    if (anchor) show(anchor, previous.pinned);
  }
}

export function applyFieldMarker(hit, mark, role) {
  if (!role) return;
  hit.dataset.fieldRole = role;
  // The gap is in the storm artwork, not in the newer forecast's actual reading.
  const sharedArtwork = ["anchor", "member", "trace", "stale-group"].includes(role);
  if (sharedArtwork && mark.querySelector(".revision-cell-temperatures"))
    mark.querySelector(":scope > svg")?.classList.add("revision-shared-icon");
}

