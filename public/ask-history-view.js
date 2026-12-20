/** Weather history answers. */
import { showEvidenceLink, showHistoryFilters } from "./ask-history-filters.js";
import { structuredQuery } from "./ask-parse.js";
import { startAnswer } from "./ask-speech.js";
import { body, calendarDay, format, node, shared, sourceType } from "./ask-state.js";
import { showRefinements } from "./ask-submit.js";
import { plot } from "./plot.js";

const historyColors = ["#205b4b", "#a15b3f", "#3d62a0", "#795183"];

export const metrics = {
  temperature_2m: "Temperature",
  wind_speed_10m: "Wind speed",
  precipitation: "Precipitation",
  temperature: "Temperature",
  wind: "Wind speed",
  precipitationMm: "Precipitation",
};

function verifiedSeries(source) {
  if (!Array.isArray(source?.points)) return [];
  return source.points
    .flatMap((point) => {
      const time = typeof point.time === "string" ? Date.parse(point.time) : NaN;
      if (!Number.isFinite(time)) return [];
      return [{ x: time, y: Number.isFinite(point.value) ? point.value : null }];
    })
    .sort((a, b) => a.x - b.x);
}

export function renderHistory(data, question, valuesCleared = false) {
  const label = metrics[data.metric] ?? "Weather";
  const dayLabel = data.date ? calendarDay(data.date) : "";
  const series = Array.isArray(data.series)
    ? data.series.flatMap((source, i) => {
        const points = verifiedSeries(source);
        if (!points.some((point) => point.y !== null)) return [];
        return [
          {
            id: String(source.id || i),
            kind: source.kind,
            label: source.label || source.id || "Source",
            provider: typeof source.retrievalSource === "string" ? source.retrievalSource : "",
            color: historyColors[i % historyColors.length],
            points,
          },
        ];
      })
    : [];
  const found = data.status === "found" && series.length;
  const clarification = data.status === "clarify";
  const title = found
    ? label + (dayLabel ? " · " + dayLabel : "")
    : clarification
      ? "One more detail"
      : "No readings found" + (dayLabel ? " · " + dayLabel : "");
  startAnswer(
    found ? "PAST WEATHER" : "HISTORY LOOKUP",
    title,
    typeof data.notice === "string" && data.notice
      ? data.notice
      : found
        ? "Source readings for " + shared.location.name + "."
        : clarification
          ? "Try one completed date at the selected place."
          : "No source returned values for this place and day.",
  );
  const planner =
    data.parser === "model"
      ? "Question interpreted by the configured model"
      : data.parser === "local"
        ? "Question interpreted locally"
        : data.parser === "manual"
          ? "Search filters applied directly"
          : data.parser === "structured"
            ? "Structured query applied directly · no model used"
            : "";
  shared.historyState = {
    question,
    filters: { date: data.date, metric: data.metric, sourceKind: "any", ...data.filters },
    unit: data.unit || "",
  };
  showHistoryFilters(shared.historyState.filters, shared.historyState.unit, data.formattedQuery);
  if (planner) body.append(node("p", planner, "ask-conditions"));
  if (valuesCleared) body.append(node("p", "Value filters cleared because the measurement changed.", "ask-conditions"));
  if (clarification && data.parser !== "model" && !structuredQuery(question)) {
    const refineButton = node("button", "Question planning", "secondary ask-evidence-button");
    refineButton.type = "button";
    refineButton.setAttribute("aria-haspopup", "dialog");
    refineButton.addEventListener("click", showRefinements);
    body.append(refineButton);
  }
  if (!found) return;
  const groups = node("div", undefined, "ask-history-sources");
  const unit = typeof data.unit === "string" ? data.unit : "";
  for (const [i, source] of series.entries()) {
    const values = source.points.flatMap((point) => (point.y === null ? [] : [point.y]));
    const lower = Math.min(...values),
      upper = Math.max(...values);
    const card = node("article", undefined, "ask-history-source ask-history-color-" + (i % historyColors.length));
    card.append(node("div", source.label, "ask-history-label"));
    const headline = lower === upper ? format(lower, unit) : format(lower) + " to " + format(upper, unit);
    card.append(
      node("strong", headline),
      node("p", sourceType(source.kind) + " · " + values.length + (values.length === 1 ? " sample" : " samples"), "muted"),
    );
    if (source.provider && source.provider !== source.label) card.append(node("p", source.provider, "muted"));
    groups.append(card);
  }
  body.append(groups);
  const figure = node("figure", undefined, "ask-snow-chart ask-history-chart");
  const graph = node("div", undefined, "chart");
  figure.append(
    graph,
    node("figcaption", "Time at " + shared.location.name + ". Ranges reflect available readings, not values for missing hours."),
  );
  body.append(figure);
  const formTime = new Intl.DateTimeFormat(undefined, { timeZone: shared.location.timezone, hour: "numeric" });
  const sampleTime = new Intl.DateTimeFormat(undefined, {
    timeZone: shared.location.timezone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const axis = [...new Set(series.flatMap((row) => row.points.map((point) => point.x)))].sort((a, b) => a - b);
  const draw = () =>
    plot(graph, series, {
      axis,
      formatX: (value) => formTime.format(value),
      formatY: (value) => format(value, unit),
      title: label + " timeline" + (dayLabel ? " on " + dayLabel : ""),
      yFloor: data.metric === "temperature_2m" ? -Infinity : 0,
    });
  draw();
  shared.chartResize = new ResizeObserver(draw);
  shared.chartResize.observe(graph);
  const tableWrap = node("div", undefined, "table-wrap");
  tableWrap.tabIndex = 0;
  tableWrap.setAttribute("role", "region");
  tableWrap.setAttribute("aria-label", "Weather readings");
  for (const source of series) {
    const table = node("table");
    table.append(
      node(
        "caption",
        [source.label, sourceType(source.kind), source.provider !== source.label ? source.provider : ""].filter(Boolean).join(" · "),
      ),
    );
    const header = table.createTHead().insertRow();
    for (const name of ["Local time", label]) {
      const th = node("th", name);
      th.scope = "col";
      header.append(th);
    }
    const rows = table.createTBody();
    for (const point of source.points) {
      const row = rows.insertRow();
      row.append(node("td", sampleTime.format(point.x)), node("td", format(point.y, unit)));
    }
    tableWrap.append(table);
  }
  showEvidenceLink("Source readings", "Past weather readings", tableWrap);
}
