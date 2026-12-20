/** Pure geometry and calendar indexing for the landing and its playback. */
const dayMs = 86_400_000;
const dayNumber = (date) => Date.parse(date + "T00:00:00Z") / dayMs;
export function daysAgo(today, stamp, zone) {
  if (!stamp || !Number.isFinite(Date.parse(stamp))) return NaN;
  const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(stamp),
  );
  return dayNumber(today) - dayNumber(parts);
}
export function revisionSlots(points, { today, zone, horizon, offset = 0 }) {
  const result = Array(horizon + 1).fill(null);
  for (const entry of points) {
    const age = entry.live ? 0 : daysAgo(today, entry.stamp, zone);
    if (!Number.isInteger(age) || age < 0 || age > horizon - offset) continue;
    const key = horizon - age,
      prior = result[key];
    if (!prior || entry.live || (!prior.live && entry.stamp > prior.stamp)) result[key] = entry;
  }
  return result;
}
export function contiguousBands(values, mode) {
  const bands = [];
  let band = null;
  const threshold = mode === "wet" ? 2.54 : (85 - 32) / 1.8;
  for (const [i, value] of values.entries()) {
    if (!Number.isFinite(value) || value < threshold) {
      band = null;
      continue;
    }
    if (!band) {
      band = { start: i, end: i, peak: value };
      bands.push(band);
    }
    band.end = i;
    band.peak = Math.max(band.peak, value);
  }
  return bands;
}
export const linkedBand = (a, b) => !!a && !!b && a.start <= b.end + 3 && b.start <= a.end + 3;
export function sparkRuns(slots, x, y) {
  let active = false;
  return slots
    .flatMap((entry, index) => {
      if (!Number.isFinite(entry?.value)) {
        active = false;
        return [];
      }
      const segment = (active ? "L" : "M") + x(index) + " " + y(entry.value);
      active = true;
      return [segment];
    })
    .join(" ");
}

/** Keep the sampled edges fixed, then round the envelope between them like a cloud bank. */
export function cloudEnvelope(samples, width, height) {
  if (!samples.length) return "";
  const bounded = (value, max) => Math.max(1, Math.min(max - 1, value));
  const round = (value) => Math.round(value * 10) / 10;
  const node = (x, y) => [bounded(x, width), bounded(y, height)];
  const first = samples[0],
    last = samples.at(-1);
  const middle = (p) => (p.top + p.bottom) / 2;
  const thickness = (p) => p.bottom - p.top;
  const hull = [node(first.x - 12, middle(first) + thickness(first) * 0.07), node(first.x - 7, first.top + thickness(first) * 0.16)];
  function side(lower) {
    const edge = lower ? "bottom" : "top";
    const direction = lower ? 1 : -1;
    const result = [];
    for (const [i, p] of samples.entries()) {
      result.push(node(p.x, p[edge]));
      const q = samples[i + 1];
      if (!q) break;
      const loft = Math.min(lower ? 4 : 10, Math.max(2, (thickness(p) + thickness(q)) * 0.1));
      const mix = (t, r) => node(p.x + (q.x - p.x) * t, p[edge] + (q[edge] - p[edge]) * t + direction * loft * r);
      result.push(mix(0.34, i % 3 === 0 ? 0.75 : 1), mix(0.67, i % 3 === 2 ? 0.89 : 0.56));
    }
    return result;
  }
  hull.push(
    ...side(false),
    node(last.x + 7, last.top + thickness(last) * 0.14),
    node(last.x + 12, middle(last)),
    node(last.x + 8, last.bottom - thickness(last) * 0.16),
    ...side(true).reverse(),
    node(first.x - 8, first.bottom - thickness(first) * 0.12),
  );
  let d = `M${hull[0].map(round).join(" ")}`;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[(i + hull.length - 1) % hull.length],
      p = hull[i],
      q = hull[(i + 1) % hull.length],
      b = hull[(i + 2) % hull.length];
    const c1 = node(p[0] + (q[0] - a[0]) * 0.13, p[1] + (q[1] - a[1]) * 0.13);
    const c2 = node(q[0] - (b[0] - p[0]) * 0.13, q[1] - (b[1] - p[1]) * 0.13);
    d += "C" + [...c1, ...c2, ...q].map(round).join(" ");
  }
  return d + "Z";
}

/** A visual convention for lead time, not a calibrated probability. */
export function leadOpacity(days) {
  if (!Number.isFinite(days)) return 1;
  return 1 - 0.67 * Math.min(1, Math.max(0, days) / 10);
}

/** Visual emphasis for archived home forecasts, based on when the run was issued. */
export const vintageOpacityStops = [
  [0, 1],
  [1, 0.92],
  [2, 0.84],
  [3, 0.76],
  [5, 0.62],
  [7, 0.52],
  [10, 0.43],
];

export function forecastVintageOpacity(age) {
  if (!Number.isFinite(age) || age <= 0) return 1;
  for (let i = 1; i < vintageOpacityStops.length; i++) {
    const [end, low] = vintageOpacityStops[i];
    if (age > end) continue;
    const [start, high] = vintageOpacityStops[i - 1];
    return high + ((low - high) * (age - start)) / (end - start);
  }
  return vintageOpacityStops.at(-1)[1];
}

/** A fixed-lead forecast is aged by its implied issue date, never by its horizon. */
export function forecastVintageAge(target, today, lead) {
  if (lead <= 0) return 0;
  return Math.max(0, (Date.parse(today) - Date.parse(target)) / 86_400_000 + lead);
}

/** Project issuance age onto the whole artwork, continuously across dates and rows. */
export function vintageGradient(firstAge, columns, width, rowHeight, daysPerColumn = 1, extraRow = false, daysPerRow = 1) {
  const gx = (-daysPerColumn * columns) / width;
  const gy = daysPerRow / rowHeight;
  const c = firstAge + (daysPerColumn - daysPerRow) / 2 - (extraRow ? 1 : 0);
  const scale = 1 / (gx * gx + gy * gy);
  const x1 = -c * gx * scale;
  const y1 = -c * gy * scale;
  return { x1, y1, x2: x1 + 10 * gx * scale, y2: y1 + 10 * gy * scale };
}

/** Linear lead time in forecast coordinates: earlier issues and later targets are equally faded. */
export function leadGradient(xToday, columnWidth, rowHeight, daysPerRow, targetOffset) {
  const gx = -1 / columnWidth,
    gy = daysPerRow / rowHeight;
  const length = 10 / (gx * gx + gy * gy);
  return {
    x1: xToday + (targetOffset * gx) / (-gx * gx - gy * gy),
    y1: (targetOffset * gy) / (-gx * gx - gy * gy),
    dx: gx * length,
    dy: gy * length,
  };
}
