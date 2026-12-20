import { forecastChangeStrength, forecastVolatility, stormArrowAttributes, stormArrowShape, stormArrowY } from "./forecast-volatility.js";
import { drawWeatherFields, protectLatestWeather } from "./home-storm-fields.js";
import { atlasContour } from "./forecast-weather-fields.js";

const ns = "http://www.w3.org/2000/svg";
function svg(name, props) {
  const element = document.createElementNS(ns, name);
  for (const [k, v] of Object.entries(props)) element.setAttribute(k, v);
  return element;
}

export function homeForecastBoundaryOptions(matrix, leads, impossible, forecastSource, opacityAt, period) {
  return {
    eligible(col, row) {
      const reading = matrix[row][col].day;
      return Boolean(reading && !impossible(col, row) && (leads[row] !== 0 || reading.kind === "station" || reading.kind === "estimate"));
    },
    // Changes can compare what is shown, but inferred storm tracks cannot bridge a provider switch in Auto.
    stormEligible: (col, row) => forecastSource !== "auto" || (leads[row] > 0 && matrix[row][col].day?.forecastLead !== leads[row]),
    leadForRow: (row) => leads[row],
    opacityAt,
    showStorms: !period,
  };
}

const cellKey = (col, row) => col + ":" + row;

function detail(day) {
  const condition = day?.recap?.condition ?? day?.condition ?? "";
  const amount = day?.precipitationMm ?? day?.recap?.precipitationMm;
  const kind = /thunder|hail/i.test(condition)
    ? "thunder"
    : /sleet|freezingRain|freezingDrizzle/i.test(condition)
      ? "ice"
      : /snow/i.test(condition)
        ? "snow"
        : /rain|showers|drizzle/i.test(condition)
          ? "rain"
          : /overcast/i.test(condition)
            ? "cloud"
            : /partlyCloudy/i.test(condition)
              ? "mixed"
              : /clear|^night$/i.test(condition)
                ? "clear"
                : /fog/i.test(condition)
                  ? "fog"
                  : Number.isFinite(amount)
                    ? amount >= 0.8
                      ? "wet"
                      : "dry"
                    : null;
  return { kind, amount, high: day?.high, low: day?.low };
}

const wetKinds = new Set(["rain", "snow", "ice", "thunder", "wet"]);

/** Verdict is about agreement with the best available reference, not age. */
export function closeToFieldReference(day, reference) {
  const a = detail(day);
  const b = detail(reference);
  const known = (key) => Number.isFinite(a[key]) && Number.isFinite(b[key]);
  if (a.kind && b.kind && a.kind !== b.kind) {
    const aWet = wetKinds.has(a.kind),
      bWet = wetKinds.has(b.kind);
    if (aWet !== bWet || (aWet && bWet && a.kind !== "wet" && b.kind !== "wet")) return false;
    if ((a.kind === "clear" && b.kind === "cloud") || (a.kind === "cloud" && b.kind === "clear") || a.kind === "fog" || b.kind === "fog")
      return false;
  }
  if (forecastChangeStrength(day, reference) >= 1) return false;
  if (known("amount")) {
    const max = Math.max(a.amount, b.amount);
    const min = Math.min(a.amount, b.amount);
    if (max - min > 2 && min / max < 0.55) return false;
  }
  return (a.kind && b.kind) || known("amount") || known("high") || known("low") ? true : null;
}

export function fieldReferenceRoles(matrix, options) {
  const output = new Map();
  const columns = matrix[0]?.length ?? 0;
  for (let col = 0; col < columns; col++) {
    const candidates = matrix.flatMap((items, row) =>
      options.eligible(col, row) && items[col]?.day ? [{ row, day: items[col].day }] : [],
    );
    const actual = candidates.find(({ row, day }) => options.leadForRow(row) === 0 && (day.kind === "station" || day.kind === "estimate"))?.day;
    const latest = candidates.find(({ row }) => options.leadForRow(row) !== 0)?.day;
    // An incomplete station reading can verify the values it measured, but not an absent precipitation type.
    const measuredWeather = actual?.condition || actual?.recap?.condition || Number.isFinite(actual?.precipitationMm);
    const reference = actual
      ? {
          ...latest,
          ...actual,
          recap: measuredWeather ? actual.recap : latest?.recap,
          condition: measuredWeather ? actual.condition : latest?.condition,
          precipitationMm: actual.precipitationMm ?? latest?.precipitationMm,
        }
      : latest;
    for (const { row, day } of candidates) {
      const lead = options.leadForRow(row);
      if (lead <= 0 || lead === day.forecastLead) continue;
      const matches = closeToFieldReference(day, reference);
      if (matches !== true) output.set(cellKey(col, row), matches === false ? "stale" : "unverified");
    }
  }
  return output;
}

/** The outer trace is an envelope, not a claim of continuous precipitation in between. */
export function stormOutline(old, current, source, target, w = 100, h = 64, limits) {
  if (!old.length || !current.length) return null;
  const cells = [...old, ...current];
  const x = Math.min(...cells.map((m) => m.col)) - 1;
  const y = Math.min(...cells.map((m) => m.row)) - 1;
  const cols = Math.max(...cells.map((m) => m.col)) - x + 2;
  const rows = Math.max(...cells.map((m) => m.row)) - y + 2;
  const res = 4;
  const dx = target.col - source.col;
  const dy = target.row - source.row;
  const length = dx * dx + dy * dy || 1;
  const field = Array.from({ length: rows * res }, (_, j) =>
    Array.from({ length: cols * res }, (_, i) => {
      const a = x + (i + 0.5) / res - 0.5;
      const b = y + (j + 0.5) / res - 0.5;
      if (limits && (a < -0.41 || b < -0.41 || a > limits.cols - 0.59 || b > limits.rows - 0.59)) return 0;
      const dist = Math.min(
        ...cells.map(({ col, row }) => Math.hypot(Math.max(0, Math.abs(a - col) - 0.34), Math.max(0, Math.abs(b - row) - 0.33))),
      );
      const t = Math.min(1, Math.max(0, ((a - source.col) * dx + (b - source.row) * dy) / length));
      const bridge = Math.hypot(a - source.col - t * dx, b - source.row - t * dy);
      return Math.max(0, Math.min(1, 0.52 + Math.max(0.27 - dist, 0.26 - bridge) * 2.6));
    }),
  );
  const d = atlasContour(field, 0.52, cols * w, h / res, 0.13, 2);
  return d ? { d, transform: `translate(${x * w} ${y * h})` } : null;
}

export function weatherFieldTraces(matrix, options, visible, latest) {
  const { moves, columns } = forecastVolatility(matrix, options);
  const voids = new Set();
  const traces = new Map();
  for (const move of moves) {
    for (const cell of move.vacated) voids.add(cellKey(cell.col, cell.row));
    for (const cell of move.superseded) traces.set(cellKey(cell.col, cell.row), cell);
  }
  const references = fieldReferenceRoles(matrix, options);
  const role = (col, row) => {
    const id = cellKey(col, row);
    return traces.has(id) ? "trace" : voids.has(id) ? "void" : references.get(id);
  };
  const w = 100;
  const h = 64;
  const onScreen = Array.from({ length: columns }, (_, col) => col).filter(visible);
  const left = (onScreen[0] ?? columns) * w;
  const right = ((onScreen.at(-1) ?? -1) + 1) * w;
  let solid = [];
  let archived = new Set();

  function arrow(layer, move) {
    const { source, target, intensity } = move;
    const across = Math.sign(target.col - source.col);
    if (!across || !visible(source.col) || left >= right) return;
    const x1 = (source.col + (across > 0 ? .56 : .27)) * w;
    const x2 = Math.max(left + 9, Math.min(right - 9, (target.col + (across > 0 ? .16 : .56)) * w));
    const [y1, targetY] = stormArrowY(source, target, h);
    const y2 = visible(target.col) ? targetY : y1 + Math.sign(targetY - y1) * .18 * h;
    const d = stormArrowShape(x1, y1, x2, y2, intensity, 1.24);
    if (d) layer.append(svg("path", stormArrowAttributes(move, d)));
  }

  return {
    role,
    registerGroups(groups, faded) {
      solid = groups;
      archived = new Set(faded.flatMap((g) => g.members.map((m) => cellKey(m.col, m.row))));
    },
    append(ribbon) {
      if (!moves.length) return;
      const ghostGroups = moves.flatMap((move) => {
        if (!move.superseded.length) return [];
        const members = move.superseded
          .filter(({ col, row }) => !archived.has(cellKey(col, row)))
          .map(({ col, row }) => {
            const reading = matrix[row][col].day;
            return {
              col,
              row,
              amount: reading.precipitationMm ?? reading.recap?.precipitationMm ?? null,
              cloud: reading.recap?.meanCloudPercent ?? reading.cloudPercent,
              high: reading.high,
              low: reading.low,
            };
          });
        return members.length ? [{ kind: move.source.storm.kind, members }] : [];
      });
      if (ghostGroups.length) {
        const echoes = drawWeatherFields(ghostGroups, columns, matrix.length, options.opacityAt, visible, false, latest);
        echoes.setAttribute("opacity", "0.52");
        echoes.setAttribute("data-storm-ghosts", "");
        ribbon.append(echoes);
      }

      const layer = svg("svg", {
        class: "revision-storm-fields revision-storm-traces",
        "aria-hidden": "true",
        focusable: "false",
        viewBox: `0 0 ${columns * w} ${matrix.length * h}`,
        preserveAspectRatio: "none",
      });
      const envelopes = svg("g", {});
      layer.append(envelopes);
      protectLatestWeather(layer, envelopes, columns, matrix.length, latest);
      for (const move of moves) {
        if (!move.superseded.length) continue;
        const active = new Map(move.footprint.map((m) => [cellKey(m.col, m.row), m]));
        const forecast = new Set(active.keys());
        for (const group of solid)
          if (group.members.some((m) => forecast.has(cellKey(m.col, m.row))))
            for (const m of group.members) active.set(cellKey(m.col, m.row), m);
        const edge = stormOutline(move.superseded, [...active.values()], move.source, move.target, w, h, {
          cols: columns,
          rows: matrix.length,
        });
        if (edge)
          envelopes.append(
            svg("path", {
              ...edge,
              fill: "none",
              stroke: "#b5d1ef",
              "stroke-opacity": 0.34,
              "stroke-width": 1.1,
              "stroke-linejoin": "round",
              "vector-effect": "non-scaling-stroke",
              "data-storm-envelope": "",
            }),
          );
      }
      for (const move of moves) arrow(layer, move);
      ribbon.append(layer);
    },
  };
}

const descriptions = {
  trace: ". Superseded storm forecast",
  void: ". Storm no longer forecast here",
  stale: ". Differs from the available reference",
  unverified: ". No comparable reference",
};
export const fieldRoleSuffix = (role) => descriptions[role] ?? "";
