/** Responsive SVG weather plot. Missing hours break a line; station samples keep true time. */
const ns = "http://www.w3.org/2000/svg";
function svg(tag, attrs, label) {
  const item = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value));
  if (label !== undefined) item.textContent = label;
  return item;
}
export function plot(target, rows, { axis, selection, formatX, formatY, title, reverse = false, yFloor = -Infinity }) {
  const w = Math.max(260, target.clientWidth);
  const h = Math.max(190, target.clientHeight);
  const xValues = [...axis.map(Number), ...rows.flatMap((row) => row.points.filter((p) => p.y !== null).map((p) => p.x))];
  const known = rows.flatMap((row) => row.points.filter((p) => p.y !== null).map((p) => p.y));
  target.replaceChildren();
  if (!known.length || !axis.length) {
    const p = document.createElement("p");
    p.className = "status";
    p.textContent = "No data at this selection.";
    target.append(p);
    return;
  }
  const minX = Math.min(...xValues),
    maxX = Math.max(...xValues);
  const minY = Math.min(...known),
    maxY = Math.max(...known);
  const pad = (maxY - minY) * 0.12 || 1;
  const lowerY = Math.max(Math.min(yFloor, minY), minY - pad),
    upperY = maxY + pad;
  const left = 65,
    right = w - 32,
    top = 12,
    bottom = h - 30;
  const x = (value) => {
    const fraction = minX === maxX ? 0.5 : (value - minX) / (maxX - minX);
    return left + (right - left) * (reverse ? 1 - fraction : fraction);
  };
  const y = (value) => bottom - (bottom - top) * ((value - lowerY) / (upperY - lowerY));
  const canvas = svg("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": title });
  for (let i = 0; i <= 4; i++) {
    const value = lowerY + ((upperY - lowerY) * i) / 4;
    canvas.append(
      svg("line", { x1: left, x2: right, y1: y(value), y2: y(value), stroke: "#d9dfd6" }),
      svg("text", { x: left - 6, y: y(value) + 4, "text-anchor": "end", fill: "#54655d", "font-size": 11 }, formatY(value)),
    );
  }
  const tickCount = w < 500 ? 4 : 7;
  for (const i of [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round(((axis.length - 1) * i) / (tickCount - 1))))]) {
    const value = axis[i];
    canvas.append(svg("text", { x: x(value), y: bottom + 20, "text-anchor": "middle", fill: "#54655d", "font-size": 11 }, formatX(value)));
  }
  if (selection !== undefined)
    canvas.append(svg("line", { x1: x(selection), x2: x(selection), y1: top, y2: bottom, stroke: "#adb9b0", "stroke-dasharray": "4 4" }));
  for (const row of rows) {
    let path = "",
      prev = false;
    const lonePoint = row.points.filter((point) => point.y !== null).length === 1;
    for (const p of row.points) {
      if (p.y === null) {
        prev = false;
        continue;
      }
      if (row.kind !== "station") path += `${prev ? "L" : "M"}${x(p.x)},${y(p.y)}`;
      if (row.kind === "station" || p.x === selection || lonePoint) {
        canvas.append(svg("circle", { cx: x(p.x), cy: y(p.y), r: row.kind === "station" ? 3 : 3.5, fill: row.color, stroke: "#fffefa" }));
      }
      prev = true;
    }
    if (path)
      canvas.append(
        svg("path", {
          d: path,
          fill: "none",
          stroke: row.color,
          "stroke-width": row.kind === "reanalysis" ? 3.2 : 2,
          "stroke-dasharray": row.kind === "reanalysis" || row.id.endsWith("-global") ? "5 4" : "none",
          "stroke-linejoin": "round",
        }),
      );
  }
  target.append(canvas);
}
