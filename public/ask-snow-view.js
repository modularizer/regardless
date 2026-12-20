/** Snow depth answers. */
import { showEvidenceLink } from "./ask-history-filters.js";
import { startAnswer } from "./ask-speech.js";
import { body, calendarDay, chips, format, node, utcTime, withPct } from "./ask-state.js";

function snowFigure(data) {
  const figure = node("figure", undefined, "ask-snow-chart");
  const count = data.forecastSnowDays;
  const levels = [
    [data.snowDays, "Confirmed snow", "#25614f"],
    [data.matchedDays - data.snowDays, "Confirmed no snow", "#aa693e"],
    [data.missingOutcomes, "Outcome missing", "#d5e1d8"],
  ];
  if (!Number.isFinite(count) || count <= 0 || !levels.every(([value]) => Number.isFinite(value) && value >= 0)) return null;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 300 15");
  svg.setAttribute("height", "15");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ask-snow-bar");
  let x = 0;
  for (const [value, , color] of levels) {
    if (!value) continue;
    const width = (value / count) * 300;
    const mark = document.createElementNS(svg.namespaceURI, "rect");
    for (const [attr, val] of Object.entries({ x, y: 0, width, height: 15, fill: color })) mark.setAttribute(attr, String(val));
    svg.append(mark);
    x += width;
  }
  const caption = node("figcaption", "What happened on days with snow in the forecast");
  const labels = node("ul", undefined, "ask-snow-legend");
  levels.forEach(([value, label], index) => labels.append(node("li", label + ": " + format(value), "ask-snow-item-" + index)));
  figure.append(caption, svg, labels);
  return figure;
}

export function renderSnow(data) {
  const rate = Number.isFinite(data.rate) ? withPct(data.rate) : null;
  const count = Number.isFinite(data.matchedDays) ? data.matchedDays : 0;
  const noForecasts = data.coverageDays === 0;
  const noSnowForecasts = !noForecasts && data.forecastSnowDays === 0;
  const headline = rate
    ? "It snowed on " + rate + " of matched days"
    : noForecasts
      ? "No archived forecasts at this lead"
      : noSnowForecasts
        ? "No snow in the archived forecasts"
        : "Not enough matched snow days";
  const explanation = rate
    ? `${data.snowDays} of ${count} days with snow in the forecast had observed snow. Days without an observation don’t count toward that rate.`
    : noForecasts
      ? "There are no qualifying Weather.gov captures for this place and lead time. That doesn’t tell us whether it snowed."
      : noSnowForecasts
        ? "The available forecasts did not mention snow. This question measures what happened when snow was forecast."
        : `${count} day${count === 1 ? "" : "s"} with a snow forecast and a verified outcome. At least ${data.minimumMatches ?? 10} are needed to estimate a rate.`;
  startAnswer("WEATHER.GOV · " + data.leadDays + " DAYS AHEAD", headline, explanation);
  if (data.fromDate && data.toDate)
    body.append(node("p", calendarDay(data.fromDate) + " to " + calendarDay(data.toDate), "ask-conditions"));
  const figure = snowFigure(data);
  if (figure) body.append(figure);
  chips(
    body,
    [
      [data.coverageDays, "days with a forecast"],
      [data.forecastSnowDays, "days forecast snow"],
      [count, "matched outcomes"],
    ]
      .filter(([value]) => Number.isFinite(value))
      .map(([value, label]) => format(value) + " " + label),
    "ask-counts",
  );
  if (rate && Number.isFinite(data.interval?.low) && Number.isFinite(data.interval?.high)) {
    body.append(
      node("p", "95% sample interval: " + withPct(data.interval.low) + " to " + withPct(data.interval.high) + ".", "ask-conditions"),
    );
  }
  if (data.notice && !noForecasts && !noSnowForecasts) body.append(node("p", data.notice, "ask-conditions"));
  if (!Array.isArray(data.evidence) || !data.evidence.length) return;
  const list = node("ul", undefined, "ask-evidence-list");
  for (const item of data.evidence) {
    const row = node("li");
    const outcome =
      typeof item.outcome?.snowed === "boolean" ? (item.outcome.snowed ? "Observed snow" : "Observed no snow") : "No verified outcome";
    row.append(
      node("strong", calendarDay(item.date) + " · " + outcome),
      node("p", "Forecast: " + item.forecast),
      node("p", "Issued " + utcTime(item.forecastIssuedAt) + " · Checked " + utcTime(item.forecastCheckedAt), "muted"),
    );
    if (item.outcome?.source)
      row.append(node("p", "Outcome source: " + item.outcome.source + (item.outcome.kind ? " · " + item.outcome.kind : ""), "muted"));
    list.append(row);
  }
  const suffix = data.forecastSnowDays > data.evidence.length ? " (latest " + data.evidence.length + ")" : "";
  showEvidenceLink("Forecasts and observations" + suffix, "Snow forecast evidence", list);
}
