/** Sparse discontinuities in the Home forecast atlas. Row 0 contains recordings, not a forecast revision. */
const W = 440;
const majorChange = 1.65;
const ROW = 38;
const namespace = "http://www.w3.org/2000/svg";
const wet = /rain|drizzle|showers|snow|sleet|hail|thunder/i;
const frozen = /snow|sleet|freezing|icePellets/i;
const severe = /thunder|hail|heavyRain|heavySnow|freezingRain/i;
const fair = /^(clear|night|mostlyClear|partlyCloudy|partlyCloudyNight)$/;
const knownDry = /^(clear|night|mostlyClear|partlyCloudy|partlyCloudyNight|overcast|fog|rimeFog)$/;
const conditionOf = (day) => day?.recap?.condition ?? day?.condition ?? "";
const amountOf = (day) => day?.precipitationMm ?? day?.recap?.precipitationMm;
const windOf = (day) => day?.recap?.windKmh ?? day?.windKmh;
const gustOf = (day) => day?.recap?.gustKmh ?? day?.gustKmh;
const cloudsOf = (day) => day?.recap?.meanCloudPercent ?? day?.cloudPercent;
const delta = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) : 0);
const ratio = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 0);

export function forecastChangeStrength(a, b) {
  if (!a || !b) return 0;
  const first = conditionOf(a);
  const next = conditionOf(b);
  const categoryChange =
    (severe.test(first) && fair.test(next)) || (severe.test(next) && fair.test(first))
      ? 1.25
      : wet.test(first) && wet.test(next) && frozen.test(first) !== frozen.test(next)
        ? 1.1
        : (wet.test(first) && fair.test(next)) || (wet.test(next) && fair.test(first))
          ? Number.isFinite(amountOf(a)) && Number.isFinite(amountOf(b)) && delta(amountOf(a), amountOf(b)) >= 4
            ? 1.08
            : 0
          : 0;
  // Daily temperature is in °C, wet amounts in mm, and wind in km/h. Missing is never zero.
  return Math.max(
    categoryChange,
    delta(a.high, b.high) / 5,
    delta(a.low, b.low) / 5,
    delta(a.temperature, b.temperature) / 5,
    delta(amountOf(a), amountOf(b)) / 8,
    delta(windOf(a), windOf(b)) / 20,
    delta(gustOf(a), gustOf(b)) / 28,
    delta(cloudsOf(a), cloudsOf(b)) / 60,
  );
}

function temperatureTilt(next, prior) {
  const changes = ["high", "low", "temperature"].flatMap((key) =>
    Number.isFinite(next?.[key]) && Number.isFinite(prior?.[key]) ? [next[key] - prior[key]] : [],
  );
  const largest = changes.sort((a, b) => Math.abs(b) - Math.abs(a))[0];
  return largest >= 4 ? "warm" : largest <= -4 ? "cool" : "neutral";
}

/** Read each endpoint independently, newer minus older. Values below 1°C don't create a wall. */
export function temperatureEdge(newer, older) {
  const change = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? a - b : 0);
  const high = change(newer?.high ?? newer?.temperature, older?.high ?? older?.temperature);
  const low = change(newer?.low, older?.low);
  const tone = (diff) => (diff >= 1 ? "warm" : diff <= -1 ? "cool" : "neutral");
  return { tones: [tone(high), tone(low)], magnitude: Math.max(Math.abs(high), Math.abs(low)) };
}

function stormSample(day) {
  if (!day) return null;
  const condition = conditionOf(day);
  const mm = amountOf(day);
  if (severe.test(condition) || (Number.isFinite(mm) && mm >= 5)) {
    const kind = frozen.test(condition) ? "snow" : /thunder|hail/i.test(condition) ? "thunder" : "rain";
    return { kind, active: true, mm: Number.isFinite(mm) && mm > 0 ? mm : null, snowfall: day.snowfallCm };
  }
  if (Number.isFinite(mm) && mm >= 0) return { kind: mm <= 1 && !wet.test(condition) ? "quiet" : "light", mm };
  if (knownDry.test(condition)) return { kind: "quiet", mm: null };
  return null;
}

/** Keep open-ended storm shapes too, but require stronger evidence before linking them. */
function storms(samples) {
  const runs = [];
  for (let i = 0; i < samples.length; i++) {
    const first = samples[i]?.storm;
    if (!first?.active) continue;
    let last = i;
    while (last + 1 < samples.length && samples[last + 1]?.storm?.active && samples[last + 1].storm.kind === first.kind) last++;
    if (last - i <= 4) {
      const slice = samples.slice(i, last + 1);
      const height = Math.max(...slice.map((entry) => entry.storm.mm ?? 0));
      const peak = slice.find((entry) => height > 0 && entry.storm.mm === height) ?? slice[Math.floor(slice.length / 2)];
      const bounded = samples[i - 1]?.storm?.kind === "quiet" && samples[last + 1]?.storm?.kind === "quiet";
      runs.push({ first: samples[i].col, last: samples[last].col, peak, kind: first.kind, mm: height || null, bounded });
    }
    i = last;
  }
  return runs;
}

function intensityRevision(before, after) {
  const usingSnow = before.kind === "snow" && [before.snowfall, after.snowfall].every(Number.isFinite);
  const a = usingSnow ? before.snowfall * 10 : before.mm;
  const b = usingSnow ? after.snowfall * 10 : after.mm;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) < 2 || ratio(a, b) >= 0.79) return 0;
  return Math.max(-1, Math.min(1, (b - a) / Math.max(a, b) * 1.6));
}

function plausibleShift(from, to, older, newer) {
  const shift = to.peak.col - from.peak.col;
  if (from.kind !== to.kind || !shift || Math.abs(shift) > 2) return false;
  if (Math.abs(to.last - to.first - (from.last - from.first)) > 1) return false;
  if (from.mm !== null && to.mm !== null ? ratio(from.mm, to.mm) < 0.53 : from.kind !== "thunder") return false;
  const leftShift = to.first - from.first, rightShift = to.last - from.last;
  if ([leftShift, rightShift].some((edge) => edge && Math.sign(edge) !== Math.sign(shift))) return false;

  // The old event must lose precipitation on its former peak date and gain it at the new peak.
  // Otherwise an unchanged broad event with a wandering maximum looks like a moved storm.
  const oldNewDate = older[to.peak.col]?.storm;
  const newOldDate = newer[from.peak.col]?.storm;
  if (!oldNewDate || !newOldDate) return false;
  // A bounded, fully translated thunderstorm can be identifiable by condition alone.
  if (from.bounded && to.bounded && oldNewDate.kind === "quiet" && newOldDate.kind === "quiet" && leftShift && rightShift) return true;
  const values = [from.mm, to.mm, oldNewDate.mm, newOldDate.mm];
  if (!values.every(Number.isFinite)) return false;
  // Don't match a disjoint storm across a missing middle date.
  const firstPeak = Math.min(from.peak.col, to.peak.col), lastPeak = Math.max(from.peak.col, to.peak.col);
  for (let col = firstPeak + 1; col < lastPeak; col++) if (!older[col]?.storm || !newer[col]?.storm) return false;
  const transfer = Math.max(2.5, Math.min(from.mm, to.mm) * .32);
  return from.mm - newOldDate.mm >= transfer && to.mm - oldNewDate.mm >= transfer;
}

function findStormMoves(matrix, eligible, columns, leadForRow) {
  const issued = new Map();
  // With fixed-lead archives, samples issued on the same calendar day lie on a diagonal.
  for (let row = 0; row < matrix.length; row++) {
    const lead = leadForRow(row);
    if (!Number.isInteger(lead) || lead < 1) continue;
    for (let col = 0; col < columns; col++) {
      if (!eligible(col, row)) continue;
      const day = matrix[row]?.[col]?.day;
      if (!day) continue;
      const key = col - lead;
      if (!issued.has(key)) issued.set(key, Array(columns).fill(null));
      issued.get(key)[col] = { col, row, storm: stormSample(day) };
    }
  }
  const edges = [];
  for (const [issue, older] of issued) {
    const newer = issued.get(issue + 1);
    if (!newer) continue;
    const previous = storms(older);
    const current = storms(newer);
    const pairs = previous.flatMap((from) => current
      .filter((to) => plausibleShift(from, to, older, newer))
      .map((to) => ({ from, to })));
    // Multiple storms are fine as long as the match is unique in both directions.
    for (const { from, to } of pairs) {
      if (pairs.filter((p) => p.from === from || p.to === to).length !== 1) continue;
      // A storm still overlapping an unchanged competing system is not a reliable move.
      const overlaps = (a, b) => a.kind === b.kind && a.first <= b.last && b.first <= a.last;
      if (current.some((candidate) => candidate !== to && overlaps(from, candidate)) ||
          previous.some((candidate) => candidate !== from && overlaps(to, candidate))) continue;
      const vacated = [];
      const superseded = [];
      for (let col = from.first; col <= from.last; col++) {
        const next = newer[col];
        if ((col >= to.first && col <= to.last) || next?.storm?.kind !== "quiet") continue;
        const baseline = older[col].storm;
        vacated.push({ col, row: next.row, oldRow: older[col].row });
        // Only trace back through consecutive forecasts that showed a comparable storm on that same date.
        // The old values remain in history, but should not visually connect to the revised storm footprint.
        for (let vintage = issue; ; vintage--) {
          const prior = issued.get(vintage)?.[col];
          if (!prior?.storm || prior.storm.kind !== baseline.kind) break;
          if (
            vintage !== issue &&
            (prior.storm.mm !== null && baseline.mm !== null ? ratio(prior.storm.mm, baseline.mm) < 0.53 : baseline.kind !== "thunder")
          )
            break;
          superseded.push({ col, row: prior.row });
        }
      }
      const footprint = newer
        .slice(to.first, to.last + 1)
        .filter(Boolean)
        .map(({ col, row }) => ({ col, row }));
      edges.push({ source: from.peak, target: to.peak, strength: Math.min(from.mm ?? 8, to.mm ?? 8), issue,
        intensity: intensityRevision(from.peak.storm, to.peak.storm), vacated, superseded, footprint });
    }
  }
  const chosen = [];
  const used = new Set();
  for (const edge of edges.sort((a, b) => b.issue - a.issue || b.strength - a.strength)) {
    const endpoints = [edge.source, edge.target].map(({ col, row }) => col + ":" + row);
    // Preserve distinct revisions, but don't run two arrowheads or tails through the same cell.
    if (endpoints.some((id) => used.has(id))) continue;
    endpoints.forEach((id) => used.add(id));
    chosen.push(edge);
    if (chosen.length === 8) break;
  }
  return chosen;
}

/** Read left/right as target-date change even when consecutive runs share a lead row. */
export function stormArrowY(source, target, height) {
  const later = target.col > source.col;
  return [(source.row + (later ? .39 : .65)) * height, (target.row + (later ? .65 : .39)) * height];
}

export function stormArrowShape(x1, y1, x2, y2, intensity = 0, scale = 1) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 1) return "";
  const dx = (x2 - x1) / length, dy = (y2 - y1) / length;
  const head = Math.min(8 * scale, length * .33);
  const bend = Math.min(4 * scale, length * .14);
  const tailWidth = scale * (1.25 + Math.max(0, -intensity) * 2.85);
  const tipWidth = scale * (1.25 + Math.max(0, intensity) * 2.85);
  const wing = tipWidth + 2.4 * scale;
  const at = (t, edge = 0) => {
    const along = (length - head) * t;
    const across = 4 * bend * t * (1 - t) + edge;
    return [x1 + dx * along - dy * across, y1 + dy * along + dx * across].map(v => v.toFixed(2)).join(" ");
  };
  const side = (sign) => Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return at(t, sign * (tailWidth + (tipWidth - tailWidth) * t));
  });
  return "M" + side(1).join("L") + "L" + at(1, wing) + "L" + x2 + " " + y2 +
    "L" + at(1, -wing) + "L" + side(-1).reverse().join("L") + "Z";
}

export function stormArrowAttributes(move, d, opacity = .93) {
  const { source, target, intensity } = move;
  const revision = intensity > 0 ? "strengthened" : intensity < 0 ? "weakened" : "steady";
  return { d, fill: "#b3eee8", stroke: "#203b51", "stroke-width": .8, "stroke-linejoin": "round",
    "vector-effect": "non-scaling-stroke", opacity,
    "data-storm-shift": target.col < source.col ? "earlier" : "later",
    "data-storm-intensity": revision,
    "data-storm-from": source.col + ":" + source.row,
    "data-storm-to": target.col + ":" + target.row };
}

export function forecastVolatility(
  matrix,
  { eligible = (_col, row) => row > 0, stormEligible = () => true, showStorms = true, firstHorizontalRow = 2, leadForRow = (row) => row, opacityAt = () => 1 } = {},
) {
  const columns = Math.max(0, ...matrix.map((row) => row.length));
  const walls = [];
  for (let row = 0; row < matrix.length; row++) {
    for (let col = 0; col < columns; col++) {
      if (!eligible(col, row)) continue;
      const day = matrix[row]?.[col]?.day;
      if (!day) continue;
      if (col > 0 && eligible(col - 1, row)) {
        const strength = forecastChangeStrength(day, matrix[row]?.[col - 1]?.day);
        if (strength >= 1)
          walls.push({
            direction: "vertical",
            row,
            col,
            strength,
            tone: temperatureTilt(day, matrix[row]?.[col - 1]?.day),
            freshness: (opacityAt(col, row) + opacityAt(col - 1, row)) / 2,
          });
      }
      if (row >= firstHorizontalRow && row > 0 && eligible(col, row - 1)) {
        const newer = matrix[row - 1]?.[col]?.day;
        const { tones, magnitude } = temperatureEdge(newer, day);
        const strength = forecastChangeStrength(day, newer);
        if (strength >= 1 || magnitude >= 1)
          walls.push({
            direction: "horizontal",
            row,
            col,
            strength: Math.max(strength, 0.74 + Math.min(0.5, magnitude / 10)),
            tone: tones.join("-"),
            freshness: (opacityAt(col, row) + opacityAt(col, row - 1)) / 2,
          });
      }
    }
  }
  const sparse = ["vertical", "horizontal"].flatMap((direction) =>
    walls
      .filter((wall) => wall.direction === direction)
      .sort((a, b) => b.strength - a.strength)
      .filter(({ strength }, i) => i < 15 || strength >= majorChange),
  );
  return {
    columns,
    walls: sparse,
    moves: showStorms ? findStormMoves(matrix, (col, row) => eligible(col, row) && stormEligible(col, row), columns, leadForRow) : [],
  };
}

function svgNode(name, attrs) {
  const el = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

// Compare thickness in CSS pixels, not independently stretched chart units.
export const wallHalfWidth = (strength) => Math.min(2.25, 0.58 + 0.7 * Math.max(0, strength - 0.75));

// A connected border retains each pair's own strength instead of spreading the peak across the whole run.
export function wallBands(walls) {
  const groups = new Map();
  for (const wall of walls) {
    const key = wall.direction + ":" + (wall.direction === "vertical" ? wall.col : wall.row);
    const group = groups.get(key) ?? [];
    group.push(wall);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((walls) => {
    const along = ({ row, col }) => (walls[0].direction === "vertical" ? row : col);
    const runs = [];
    for (const wall of walls.sort((a, b) => along(a) - along(b))) {
      const last = runs.at(-1);
      const position = along(wall);
      if (last && last.end === position) {
        last.end = position + 1;
        last.samples.push(wall);
      } else runs.push({ ...wall, from: position, end: position + 1, samples: [wall] });
    }
    return runs;
  });
}

function appearance({ strength, freshness, tone, direction }) {
  const major = strength >= majorChange;
  const palette = major
    ? { neutral: "#e1ccff", warm: "#ffd1a8", cool: "#b6edff" }
    : direction === "vertical"
      ? { neutral: "#edc18e", warm: "#e9a987", cool: "#b6c9cb" }
      : { neutral: "#c6afe7", warm: "#d8add6", cool: "#a5c8e7" };
  let [left, right = left] = tone.split("-");
  if (major && left !== right && (left === "neutral" || right === "neutral")) left = right = left === "neutral" ? right : left;
  const alpha = major ? 0.94 * (0.65 + freshness * 0.35) : freshness * Math.min(0.91, 0.66 + (strength - 1) * 0.12);
  return { left: palette[left], right: palette[right], alpha };
}

let wallSequence = 0;
function drawWall({ direction, from, end, col, row, samples }, columns, rows) {
  const vertical = direction === "vertical";
  const pos = (n, count) => (100 * n) / count + "%";
  const frame = svgNode("svg", {
    viewBox: vertical ? "0 0 6 100" : "0 0 100 6",
    preserveAspectRatio: "none",
    focusable: false,
    "data-wall-axis": direction,
  });
  Object.assign(frame.style, {
    position: "absolute",
    top: pos(vertical ? from : row, rows),
    left: pos(vertical ? col : from, columns),
    width: vertical ? "6px" : pos(end - from, columns),
    height: vertical ? pos(end - from, rows) : "6px",
    transform: vertical ? "translateX(-3px)" : "translateY(-3px)",
  });
  const defs = svgNode("defs", {});
  const id = "weather-wall-" + ++wallSequence;
  const gradient = svgNode("linearGradient", { id, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 });
  const looks = samples.map(appearance);
  const stop = (offset, color, opacity) => gradient.append(svgNode("stop", { offset, "stop-color": color, "stop-opacity": opacity }));
  stop(0, looks[0].left, 0);
  for (const [i, look] of looks.entries()) {
    stop((i + 0.34) / samples.length, look.left, look.alpha);
    stop((i + 0.66) / samples.length, look.right, look.alpha);
  }
  stop(1, looks.at(-1).right, 0);
  defs.append(gradient);
  frame.append(defs);
  const knots = [[0, 0], ...samples.map(({ strength }, i) => [(100 * (i + 0.5)) / samples.length, wallHalfWidth(strength)]), [100, 0]];
  const point = (along, across) => (vertical ? 3 + across + " " + along : along + " " + (3 + across));
  const curve = (points, sign) =>
    points
      .slice(1)
      .map(([b, yb], i) => {
        const [a, ya] = points[i];
        const mid = (a + b) / 2;
        return "C" + point(mid, sign * ya) + " " + point(mid, sign * yb) + " " + point(b, sign * yb);
      })
      .join("");
  frame.append(
    svgNode("path", {
      d: "M" + point(0, 0) + curve(knots, 1) + curve([...knots].reverse(), -1) + "Z",
      fill: "url(#" + id + ")",
      "data-weather-wall": direction,
      "data-wall-impact": samples.some(({ strength }) => strength >= majorChange) ? "major" : "moderate",
      "data-wall-tone": samples.map(({ tone }) => tone).join(" "),
    }),
  );
  return frame;
}

export function renderForecastVolatility(matrix, options) {
  const { columns, walls, moves } = forecastVolatility(matrix, options);
  const overlay = document.createElement("div");
  overlay.className = "forecast-volatility";
  overlay.setAttribute("aria-hidden", "true");
  Object.assign(overlay.style, { position: "absolute", inset: "0", pointerEvents: "none" });
  if (!columns) return overlay;
  for (const band of wallBands(walls)) overlay.append(drawWall(band, columns, matrix.length));
  const svg = svgNode("svg", {
    viewBox: `0 0 ${W} ${ROW * matrix.length}`,
    preserveAspectRatio: "none",
    focusable: false,
    "pointer-events": "none",
  });
  Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
  const cell = W / columns;
  for (const move of moves) {
    const { source, target, intensity } = move;
    if (source.col === target.col) continue;
    const x1 = (source.col + .5) * cell;
    const x2 = (target.col + .5) * cell;
    const [y1, y2] = stormArrowY(source, target, ROW);
    const freshness = ((options?.opacityAt?.(source.col, source.row) ?? 1) + (options?.opacityAt?.(target.col, target.row) ?? 1)) / 2;
    const d = stormArrowShape(x1, y1, x2, y2, intensity, Math.min(1, cell / 60));
    if (d) svg.append(svgNode("path", stormArrowAttributes(move, d, .4 + .6 * freshness)));
  }
  if (svg.firstElementChild) overlay.append(svg);
  return overlay;
}
