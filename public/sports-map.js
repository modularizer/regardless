/** Local route map. No tile service, tracing request, or navigation dependency. */
const SVG = "http://www.w3.org/2000/svg";
const W = 640,
  H = 380,
  DAY = 86_400_000,
  DEG_KM = 111.195;
const colors = { recent: "#116c53", week: "#93631d", old: "#627786", report: "#415da8" };
const fullTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
});
const wrap = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
const turn = (x) => ((x % 360) + 360) % 360;
const position = (p) =>
  p && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
const time = (report) => Date.parse(report.occurredAt);
const dateLabel = (report) => (Number.isFinite(time(report)) ? fullTime.format(time(report)) : "Time not available");
const friendlyKind = (report) => (report.kind === "grooming" ? "Groomed" : "Reported");

function dom(tag, cls, label) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (label) el.textContent = label;
  return el;
}
function svg(tag, attrs = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}
function button(label, act, aria = label) {
  const b = dom("button", "secondary", label);
  b.type = "button";
  b.setAttribute("aria-label", aria);
  b.addEventListener("click", act);
  return b;
}
function displayColor(report, now) {
  if (report.kind !== "grooming") return colors.report;
  const age = now - time(report);
  if (!Number.isFinite(age) || age < 0) return colors.old;
  return age < DAY ? colors.recent : age < 7 * DAY ? colors.week : colors.old;
}

// Choose the narrowest longitude interval, including across the date line.
function fit(points) {
  if (!points.length) return null;
  const longitudes = [...new Set(points.map((p) => turn(p.longitude)))].sort((a, b) => a - b);
  let gap = -1,
    start = 0,
    minLat = 90,
    maxLat = -90;
  for (let i = 0; i < longitudes.length; i++) {
    const a = longitudes[i],
      b = longitudes[(i + 1) % longitudes.length] + (i === longitudes.length - 1 ? 360 : 0);
    if (b - a > gap) {
      gap = b - a;
      start = b % 360;
    }
  }
  for (const p of points) {
    minLat = Math.min(minLat, p.latitude);
    maxLat = Math.max(maxLat, p.latitude);
  }
  const latitude = (minLat + maxLat) / 2,
    longitude = start + (360 - gap) / 2;
  const cosine = Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
  const dx = Math.max((360 - gap) * cosine, 0.007),
    dy = Math.max(maxLat - minLat, 0.007);
  const units = Math.max(dx / (W - 100), dy / (H - 100));
  return { latitude, longitude, cosine, units };
}

function stepFor(value) {
  const scale = 10 ** Math.floor(Math.log10(value));
  return (value / scale <= 1 ? 1 : value / scale <= 2 ? 2 : value / scale <= 5 ? 5 : 10) * scale;
}
function mark(value, axis, step) {
  const n = axis === "lon" ? wrap(value) : value;
  const rounded = Math.abs(n).toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(step)))));
  return rounded + "°" + (Math.abs(n) < 1e-9 ? "" : axis === "lon" ? (n < 0 ? "W" : "E") : n < 0 ? "S" : "N");
}

/** Reports may contain a point, GPX segments, or both. Picking returns a map-estimated coordinate. */
export function mountSportsMap(container, { onSelect, onPick } = {}) {
  const shell = dom("section", "sports-map");
  shell.setAttribute("aria-label", "Routes and grooming map");
  const header = dom("div", "sports-map-heading"),
    title = dom("h2", "", "Route map");
  const toolbar = dom("div", "sports-map-toolbar"),
    stage = dom("div", "sports-map-stage");
  const overview = svg("svg", { viewBox: `0 0 ${W} ${H}`, "aria-label": "Local route plot, north up" });
  const empty = dom("p", "sports-map-empty", "Add a route or location to see it here.");
  const caption = dom("p", "sports-map-selection", "Select a line, marker, or report to see its exact time.");
  const legend = dom("ul", "sports-map-legend");
  for (const [color, label] of [
    [colors.recent, "Groomed <24h"],
    [colors.week, "Groomed 1–7d"],
    [colors.old, "Groomed 7+d"],
    [colors.report, "Condition report"],
  ]) {
    const li = dom("li", "", label),
      swatch = svg("svg", { width: 16, height: 8, "aria-hidden": "true" });
    swatch.append(svg("line", { x1: 2, y1: 4, x2: 14, y2: 4, stroke: color, "stroke-width": 4, "stroke-linecap": "round" }));
    li.prepend(swatch);
    legend.append(li);
  }
  const note = dom("p", "sports-map-note", "North up · Saved coordinates only · No basemap");
  caption.setAttribute("role", "status");
  let reports = [],
    geometry = [],
    bounds = null,
    selected,
    picking = false,
    zoom = 1,
    center = null;
  const changeZoom = (factor) => {
    zoom = Math.min(32, Math.max(0.5, zoom * factor));
    render();
  };
  toolbar.append(
    button("−", () => changeZoom(1 / 1.5), "Zoom out"),
    button("+", () => changeZoom(1.5), "Zoom in"),
    button(
      "Fit",
      () => {
        zoom = 1;
        center = null;
        render();
      },
      "Fit all routes",
    ),
  );
  if (typeof onPick === "function")
    toolbar.append(
      button(
        "Pick point",
        () => {
          picking = !picking;
          render();
          if (picking) overview.focus();
        },
        "Pick a location on the map",
      ),
    );
  const picker = typeof onPick === "function" ? toolbar.lastElementChild : null;
  const label = () =>
    selected
      ? `${selected.name} · ${friendlyKind(selected)} ${dateLabel(selected)}`
      : "Select a line, marker, or report to see its exact time.";
  header.append(title, toolbar);
  stage.append(overview, empty);
  shell.append(header, stage, caption, legend, note);
  container.append(shell);

  function choose(report, notify) {
    selected = report;
    if (report && notify) onSelect?.(report);
    caption.textContent = label();
    for (const el of overview.querySelectorAll(".sports-map-route")) {
      const active = el.dataset.reportId === report?.id;
      el.classList.toggle("is-selected", active);
      el.setAttribute("aria-pressed", String(active));
      if (active && el !== document.activeElement) overview.append(el);
    }
  }

  function projection() {
    if (!bounds) return null;
    const units = bounds.units / zoom,
      middle = center ?? bounds,
      c = bounds.cosine;
    return {
      forward: (lat, lon) => [W / 2 + (wrap(lon - middle.longitude) * c) / units, H / 2 - (lat - middle.latitude) / units],
      inverse: (x, y) => ({
        latitude: middle.latitude - (y - H / 2) * units,
        longitude: wrap(middle.longitude + ((x - W / 2) * units) / c),
      }),
      units,
      middle,
      c,
    };
  }

  function render() {
    overview.replaceChildren();
    const project = projection();
    empty.hidden = Boolean(project);
    overview.toggleAttribute("hidden", !project);
    for (const control of toolbar.children) control.disabled = !project;
    if (picker) {
      picker.setAttribute("aria-pressed", String(picking));
      overview.classList.toggle("is-picking", picking);
    }
    overview.setAttribute("tabindex", "0");
    overview.setAttribute(
      "aria-label",
      picking
        ? "Pick a map location. Use arrow keys to pan or Enter to select the center."
        : "Route plot, north up. Use arrow keys to pan.",
    );
    caption.textContent = picking ? "Tap the map to choose a location, or press Enter for the center." : label();
    if (!project) return;
    const scales = svg("g", { "aria-hidden": "true", class: "sports-map-grid" });
    const { units, middle, c } = project;
    const lonStep = stepFor((W * units) / c / 6),
      latStep = stepFor((H * units) / 5);
    const lonMin = middle.longitude - (W * units) / 2 / c,
      lonMax = middle.longitude + (W * units) / 2 / c;
    const latMin = Math.max(-90, middle.latitude - (H * units) / 2),
      latMax = Math.min(90, middle.latitude + (H * units) / 2);
    function gridLine(value, longitude) {
      const [x, y] = project.forward(longitude ? middle.latitude : value, longitude ? value : middle.longitude);
      if ((longitude && (x < 20 || x > W - 42)) || (!longitude && (y < 17 || y > H - 20))) return;
      const line = longitude ? { x1: x, y1: 0, x2: x, y2: H } : { x1: 0, y1: y, x2: W, y2: y };
      const text = svg("text", { x: longitude ? x + 4 : 8, y: longitude ? H - 8 : y - 4 });
      text.textContent = mark(value, longitude ? "lon" : "lat", longitude ? lonStep : latStep);
      scales.append(svg("line", line), text);
    }
    // Avoid wrap duplicates at world zoom.
    for (
      let n = Math.ceil(Math.max(lonMin, middle.longitude - 180) / lonStep);
      n * lonStep <= Math.min(lonMax, middle.longitude + 180);
      n++
    )
      gridLine(n * lonStep, true);
    for (let n = Math.ceil(latMin / latStep); n * latStep <= latMax; n++) gridLine(n * latStep, false);
    const km = stepFor((W * units * DEG_KM) / 10),
      bar = km / (DEG_KM * units);
    const ruler = svg("g", { class: "sports-map-ruler" });
    ruler.append(svg("line", { x1: W - 22 - bar, y1: 24, x2: W - 22, y2: 24 }));
    const scale = svg("text", { x: W - 22, y: 18, "text-anchor": "end" });
    scale.textContent = km < 1 ? Math.round(km * 1000) + " m" : km + " km";
    ruler.append(scale);
    scales.append(ruler);
    overview.append(scales);
    const now = Date.now();
    for (const { report, segments, point } of geometry) {
      const group = svg("g", {
        class: "sports-map-route",
        role: "button",
        tabindex: picking ? -1 : 0,
        "aria-label": `${report.name}; ${friendlyKind(report)} ${dateLabel(report)}`,
        "aria-pressed": "false",
      });
      group.dataset.reportId = report.id;
      const color = displayColor(report, now);
      const title = svg("title");
      title.textContent = `${report.name} · ${friendlyKind(report)} ${dateLabel(report)}`;
      group.append(title);
      const drawPoint = (p) => {
        const [cx, cy] = project.forward(p.latitude, p.longitude);
        group.append(
          svg("circle", { cx, cy, r: 15, class: "sports-map-hit" }),
          svg("circle", { cx, cy, r: 6, fill: color, class: "sports-map-dot" }),
        );
      };
      for (const segment of segments) {
        if (segment.length === 1) {
          drawPoint(segment[0]);
          continue;
        }
        let d = "",
          prev;
        for (const p of segment) {
          const xy = project.forward(p.latitude, p.longitude);
          const pause = !prev || Math.abs(xy[0] - prev[0]) > (180 * c) / units;
          d += (pause ? "M" : "L") + xy[0].toFixed(2) + " " + xy[1].toFixed(2);
          prev = xy;
        }
        group.append(svg("path", { d, class: "sports-map-hit" }), svg("path", { d, stroke: color, class: "sports-map-path" }));
      }
      if (point) drawPoint(point);
      group.addEventListener("click", () => {
        if (!picking) choose(report, true);
      });
      group.addEventListener("keydown", (e) => {
        if (!picking && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          choose(report, true);
        }
      });
      overview.append(group);
    }
    if (selected) choose(selected, false);
  }

  function emitPick(point) {
    if (!position(point)) return;
    picking = false;
    render();
    const values = { latitude: Number(point.latitude.toFixed(5)), longitude: Number(point.longitude.toFixed(5)) };
    onPick?.(values);
    caption.textContent = `Selected location: ${values.latitude}°, ${values.longitude}°.`;
    picker?.focus();
  }
  overview.addEventListener("click", (event) => {
    if (!picking) return;
    const matrix = overview.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (p.x < 0 || p.x > W || p.y < 0 || p.y > H) return;
    emitPick(projection().inverse(p.x, p.y));
  });
  overview.addEventListener("keydown", (event) => {
    if (picking && event.key === "Enter") {
      event.preventDefault();
      emitPick(projection().inverse(W / 2, H / 2));
    }
    if (event.target !== overview && !picking) return;
    const current = projection();
    if (!current) return;
    if (event.key === "Escape" && picking) {
      picking = false;
      render();
      picker?.focus();
      return;
    }
    const key = event.key;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) {
      event.preventDefault();
      const x = W / 2 + (key === "ArrowRight" ? W / 5 : key === "ArrowLeft" ? -W / 5 : 0);
      const y = H / 2 + (key === "ArrowDown" ? H / 5 : key === "ArrowUp" ? -H / 5 : 0);
      center = current.inverse(x, y);
      center.latitude = Math.max(-90, Math.min(90, center.latitude));
      render();
    }
  });

  render();
  return {
    setReports(value) {
      reports = Array.isArray(value) ? value : [];
      geometry = reports
        .flatMap((report) => {
          const segments = Array.isArray(report.segments)
            ? report.segments
                .filter(Array.isArray)
                .map((item) => item.filter(position))
                .filter((item) => item.length)
            : [];
          const point = position(report.point) ? report.point : undefined;
          return point || segments.length ? [{ point, segments, report }] : [];
        })
        .sort((a, b) => (time(a.report) || 0) - (time(b.report) || 0));
      const points = [];
      for (const { point, segments } of geometry) {
        if (point) points.push(point);
        for (const segment of segments) for (const p of segment) points.push(p);
      }
      bounds = fit(points);
      zoom = 1;
      center = null;
      if (!bounds) picking = false;
      selected = reports.find((report) => report.id === selected?.id);
      render();
    },
    selectReport(id) {
      choose(
        reports.find((report) => report.id === id),
        false,
      );
    },
    destroy() {
      shell.remove();
    },
  };
}
