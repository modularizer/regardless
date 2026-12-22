import { renderFabricTie } from "./knot-fabric.js";
import { categories, findKnots, knots } from "./knot-catalog.js";
import { renderKnotRope } from "./knot-rope.js";
const $ = id => document.getElementById(id);
const node = (tag, copy, className) => {
  const result = document.createElement(tag);
  if (copy !== undefined) result.textContent = copy;
  if (className) result.className = className;
  return result;
};
const svgNode = (tag, attrs = {}) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
let artSerial = 0;
function line(parent, d, attrs) { parent.append(svgNode("path", { d, ...attrs })); }
function icon(d) {
  const s = svgNode("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  line(s, d, {});
  return s;
}
const backPath = "m14 6-6 6 6 6";
const nextPath = "m10 6 6 6-6 6";
const restartPath = "M4 10a8 8 0 1 1 0 4M4 5v5h5";
const outPath = "M13 5h6v6m0-6-8 8m5 1v5H5V8h5";
function label(control, name) {
  control.setAttribute("aria-label", name);
  control.title = name;
}
function art(drawing, label, mode = "lesson") {
  if (drawing.fabric) {
    const host = node("div", undefined, "knot-image");
    host.append(renderFabricTie(drawing.fabric, label, mode === "lesson"));
    return host;
  }
  const { rope, tip, second, next, bridges, post } = drawing;
  const id = "knot-art-" + ++artSerial, showGuides = mode === "lesson";
  const host = node("div", undefined, "knot-image");
  let canvas;
  try { if (mode === "lesson") canvas = renderKnotRope(drawing, showGuides); } catch { /* Keep the authored SVG when canvas is unavailable. */ }
  if (canvas) host.append(canvas);
  const svg = svgNode("svg", { viewBox: "0 0 360 234", class: "knot-art knot-art-" + mode });
  svg.setAttribute("aria-hidden", "true");
  if (showGuides) { svg.removeAttribute("aria-hidden"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); }
  const defs = svgNode("defs");
  const marker = svgNode("marker", { id: id + "-arrow", viewBox: "0 0 10 10", refX: 8.5, refY: 5, orient: "auto", markerWidth: 5, markerHeight: 5 });
  line(marker, "M1 1L8 5L1 9", { fill: "none", stroke: "#f5a58d", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" });
  defs.append(marker);
  svg.append(defs);
  function strand(d, color, bridge = false) {
    if (!d) return;
    const g = svgNode("g", { class: "knot-strand strand-" + color + (bridge ? " knot-bridge" : "") });
    for (const kind of ["edge", "body", "shine", "braid"]) line(g, d, { class: kind });
    svg.append(g);
  }
  if (!canvas) {
  if (post) {
    const rail = post === "rail";
    svg.append(svgNode("rect", { x: rail ? 30 : 151, y: rail ? 65 : 22, width: rail ? 300 : 65, height: rail ? 35 : 192, rx: 10, class: "knot-post" }));
    line(svg, rail ? "M45 74 H314 M47 90 H314" : "M162 27 V207 M201 28 V207", { class: "knot-post-grain" });
  }
  strand(rope, "gold");
  strand(second, "blue");
  // Hide only the parts of the rope that pass behind a rail or post.
  if (post === "rail") {
    svg.append(svgNode("rect", { x: 30, y: 67, width: 300, height: 18, rx: 3, class: "knot-post knot-post-front" }));
    line(svg, "M45 74 H314", { class: "knot-post-grain" });
  }
  for (const [fragment, which] of bridges) strand(fragment, which ? "blue" : "gold", true);
  }
  if (showGuides && next) line(svg, next, { class: "knot-motion", "marker-end": "url(#" + id + "-arrow)" });
  if (showGuides && tip) {
    const [x,y] = tip;
    svg.append(svgNode("circle", { cx: x, cy: y, r: 7, class: "knot-tip" }));

  }
  host.append(svg);
  return host;
}

const library = $("knot-library"), list = $("knot-list"), search = $("knot-query"), filters = $("knot-filters"), lesson = $("knot-lesson");
let category = "all", current, stepIndex = 0, fromLibrary, libraryScroll = 0, view;
const scrollHost = library.closest(".home-scroll");
const embedded = Boolean($("knot-grid-track"));
const readScroll = () => scrollHost?.scrollTop ?? window.scrollY;
const setScroll = value => scrollHost ? (scrollHost.scrollTop = value) : window.scrollTo(0, value);
const categoryGlyph = {
  all: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  stopper: "M2 12h6m8 0h6M8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0m1.6-2.7 4.8 5.4",
  loop: "M6 21c2.1-4 12-8 12-13a6 6 0 0 0-12 0c0 5 8 8 11 13m-8-5 4 2",
  bend: "M2 16h4c4 0 8-8 11-8h5M2 8h4c4 0 4 8 8 8h8",
  hitch: "M12 2v5m0 10v5M4 7h10a3 3 0 0 1 0 6H8a2 2 0 0 0 0 4h12",
  binding: "M4 6h16v13H4zM4 11h16M12 6v13m0-13c-1.4-5-7.5-3.2-3.5-.7A7 7 0 0 0 12 6c1.4-5 7.5-3.2 3.5-.7A7 7 0 0 1 12 6",
};
const filterButtons = [];
for (const [key, name] of Object.entries(categories)) {
  const button = node("button", undefined, "knot-control");
  button.type = "button";
  label(button, name);
  button.append(icon(categoryGlyph[key]));
  button.addEventListener("click", () => { category = key; showList(); });
  filterButtons.push([key, button]);
  filters.append(button);
}
function showList() {
  const matches = findKnots(search.value, category);
  if (embedded) { showKnotGrid(matches); return; }
  $("knot-headline").textContent = category === "all" ? "Knots" : categories[category];
  for (const [key, b] of filterButtons) b.setAttribute("aria-pressed", String(key === category));
  $("knot-result").classList.toggle("is-empty", !matches.length);
  $("knot-result").textContent = matches.length === 0 ? "No matches. Try a different name or knot type." :
    matches.length + (matches.length === 1 ? " knot" : " knots");
  const tiles = matches.map(knot => {
    const item = node("li"), a = node("button", undefined, "knot-tile");
    a.type = "button";
    a.addEventListener("click", () => openKnot(knot));
    a.dataset.knot = knot.id;
    const image = node("div", undefined, "knot-tile-art");
    image.append(art(knot.steps.at(-1).drawing, "", "tile"));
    const name = node("span", knot.name, "knot-tile-name");
    a.append(image, name);
    item.append(a);
    return item;
  });
  list.replaceChildren(...tiles);
}
search.addEventListener("input", showList);
const searchToggle = $("knot-search-toggle");
searchToggle?.addEventListener("click", () => {
  const panel = $("knot-search");
  panel.hidden = !panel.hidden;
  searchToggle.setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) search.focus();
  else {
    search.value = "";
    showList();
  }
});

function showStep(i, focus = false) {
  i = Math.max(0, Math.min(current.steps.length - 1, i));
  stepIndex = i;
  const step = current.steps[i];
  const end = i === current.steps.length - 1;
  view.counter.textContent = (i + 1) + " / " + current.steps.length;
  view.stepTitle.textContent = step.title;
  view.instruction.textContent = step.text;
  view.image.replaceChildren(art(step.drawing, step.title + ". " + step.text));
  view.previous.disabled = i === 0;
  label(view.next, end ? "Start over" : "Next step");
  view.next.replaceChildren(icon(end ? restartPath : nextPath));
  view.marks.forEach((mark, j) => {
    if (i === j) mark.setAttribute("aria-current", "step");
    else mark.removeAttribute("aria-current");
  });
  if (focus) view.stepTitle.focus({ preventScroll: true });
}
function lessonButton(copy, className, fn) {
  const button = node("button", copy, className);
  button.type = "button";
  button.addEventListener("click", fn);
  return button;
}
function showLesson(knot) {
  current = knot;
  library.hidden = true;
  lesson.hidden = false;
  const back = lessonButton(undefined, "knot-control", closeLesson);
  label(back, "All knots");
  back.append(icon(backPath));
  const heading = node("header", undefined, "knot-lesson-heading");
  const title = node("h1", knot.name);
  title.id = "knot-lesson-title";
  title.tabIndex = -1;
  heading.append(title,node("p",knot.use));
  const top = node("div", undefined, "knot-lesson-top");
  top.append(back, heading);
  const body = node("div", undefined, "knot-lesson-body");
  const plate = node("figure", undefined, "knot-lesson-plate");
  const image = node("div", undefined, "knot-lesson-art");
  const key = node("figcaption", undefined, "knot-legend");
  key.append(node("span", "Marked tip", "legend-tip"));
  if (knot.steps.some(step => step.drawing.next)) key.append(node("span", "Next move", "legend-motion"));
  if (knot.steps.some(step => step.drawing.second)) key.append(node("span", "Second rope", "legend-second"));
  plate.append(image, key);
  const instructions = node("section", undefined, "knot-instructions");
  const counter = node("p", "", "knot-counter");
  const stepTitle = node("h2", "");
  stepTitle.tabIndex = -1;
  const instruction = node("p", "", "knot-instruction-text");
  const live = node("div");
  live.setAttribute("aria-live", "polite");
  live.append(counter, stepTitle, instruction);
  const steps = node("div", undefined, "knot-step-marks");
  steps.setAttribute("role", "group");
  steps.setAttribute("aria-label", "Jump to step");
  const marks = knot.steps.map((step, i) => {
    const button = lessonButton(undefined, "knot-control", () => showStep(i));
    button.append(node("span", undefined, "knot-step-dot"));
    button.setAttribute("aria-label", "Step " + (i+1) + ": " + step.title);
    steps.append(button);
    return button;
  });
  const controls = node("div", undefined, "knot-lesson-controls");
  const previous = lessonButton(undefined, "knot-control", () => showStep(stepIndex - 1, stepIndex === 1));
  previous.append(icon(backPath));
  label(previous,"Previous step");
  const next = lessonButton(undefined, "knot-control is-primary", () => showStep(stepIndex === knot.steps.length - 1 ? 0 : stepIndex + 1));
  const reference = node("a", undefined, "knot-control knot-reference");
  reference.href = knot.source;
  reference.target = "_blank";
  reference.rel = "noopener noreferrer";
  reference.append(icon(outPath));
  label(reference, "Reference demonstration");
  controls.append(previous, steps, next, reference);
  instructions.append(live, controls);
  body.append(plate, instructions);
  lesson.replaceChildren(top, body);
  view = { image, counter, stepTitle, instruction, previous, next, marks };
  showStep(0);
  lesson.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      showStep(stepIndex + (event.key === "ArrowRight" ? 1 : -1));
    }
  };
  setScroll(0);
  title.focus({ preventScroll: true });
}
function bindKnotGrid() {
  const track = $("knot-grid-track");
  const left = $("knot-grid-left"), right = $("knot-grid-right");
  const refresh = () => {
    left.disabled = track.scrollLeft < 2;
    right.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
  };
  function shift(direction) {
    track.scrollBy({
      left: direction * (list.firstElementChild?.getBoundingClientRect().width || 0),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
    });
  }
  left.addEventListener("click", () => shift(-1));
  right.addEventListener("click", () => shift(1));
  track.addEventListener("scroll", refresh, { passive: true });
  new ResizeObserver(refresh).observe(track);
  $("home-knot-panel").addEventListener("knot-rows-changed", showList);
}
let gridKnot, gridStep;
const knotStageVisuals = new Map();
const knotSlug = id => id.replace(/-knot$/, "");
export function showLinkedKnot(slug, step = 1) {
  if (!embedded || !slug) return;
  const knot = knots.find(item => item.id === slug || knotSlug(item.id) === slug);
  if (knot) selectGridStep(knot, Math.min(knot.steps.length - 1, Math.max(0, step - 1)));
}
export function revealSelectedKnot() {
  if (!embedded || !gridKnot) return;
  const track = $("knot-grid-track");
  const col = list.querySelector(`.knot-grid-head[data-knot="${gridKnot.id}"]`)?.closest("li");
  if (!col || !track.clientWidth) return;
  const start = col.offsetLeft;
  if (start < track.scrollLeft || start + col.offsetWidth > track.scrollLeft + track.clientWidth) track.scrollLeft = start;
}
export function currentKnotPath() {
  return gridKnot ? "/knots/" + knotSlug(gridKnot.id) + (gridStep > 0 ? "/" + (gridStep + 1) : "") : "/knots";
}
function stagedArt(knot, index) {
  const key = knot.id + ":" + index;
  // Reuse the existing lit braided-rope renderer; avoid rerendering on search/filter.
  if (!knotStageVisuals.has(key)) knotStageVisuals.set(key, art(knot.steps[index].drawing, "", "tile"));
  return knotStageVisuals.get(key);
}
function selectGridStep(knot, index) {
  if (!knot || index < 0 || index >= knot.steps.length) return;
  gridKnot = knot;
  gridStep = index;
  const step = knot.steps[index], summary = $("knot-summary");
  const copy = node("div", undefined, "knot-summary-copy");
  const heading = node("h1", knot.name, "knot-summary-title");
  heading.id = "knot-headline";
  const line = node("p", step.title + " · " + (index + 1) + "/" + knot.steps.length, "knot-summary-step");
  const caption = node("p", step.text, "knot-summary-instruction");
  const controls = node("div", undefined, "knot-summary-controls");
  for (const [dir, name, path] of [[-1, "Previous step", backPath], [1, "Next step", nextPath]]) {
    const b = lessonButton(undefined, "knot-control", () => {
      selectGridStep(knot, index + dir);
      const next = summary.querySelector('[aria-label="' + name + '"]:not(:disabled), button:not(:disabled)');
      next?.focus({ preventScroll: true });
    });
    b.setAttribute("aria-label", name);
    b.append(icon(path));
    b.disabled = !knot.steps[index + dir];
    controls.append(b);
  }
  copy.append(heading, line, caption);
  const visual = node("div", undefined, "knot-summary-visual");
  visual.append(art(step.drawing, step.title + ". " + step.text, "summary"), controls);
  summary.replaceChildren(copy, visual);
  for (const b of list.querySelectorAll("button[data-knot]")) {
    if (b.dataset.step !== undefined) {
      if (b.dataset.knot === knot.id && Number(b.dataset.step) === index) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    } else b.setAttribute("aria-pressed", String(b.dataset.knot === knot.id));
  }
  $("home-knot-panel")?.dispatchEvent(new Event("knot-selection-changed"));
}
function showKnotGrid(matches) {
  const result = $("knot-result");
  result.classList.toggle("is-empty", !matches.length);
  result.textContent = matches.length ? matches.length + " knots" : "No matching knots";
  const stages = Math.max(Number($("home-knot-panel").dataset.rows) || 8, ...matches.map(knot => knot.steps.length));
  list.style.setProperty("--knot-stage-count", stages);
  const cols = matches.map(knot => {
    const col = node("li", undefined, "knot-grid-col");
    const head = lessonButton(undefined, "knot-grid-head", () => selectGridStep(knot, 0));
    head.append(node("span", knot.name));
    head.dataset.knot = knot.id;
    const body = node("div", undefined, "revision-hits knot-grid-stages");
    for (let index = 0; index < stages; index++) {
      const step = knot.steps[index];
      if (!step) {
        const empty = node("span", undefined, "knot-grid-empty");
        empty.setAttribute("aria-hidden", "true");
        body.append(empty);
        continue;
      }
      const cell = lessonButton(undefined, "revision-ordinary-cell knot-stage-cell", () => selectGridStep(knot, index));
      cell.dataset.knot = knot.id;
      cell.dataset.step = index;
      cell.setAttribute("aria-label", knot.name + ", step " + (index + 1) + ": " + step.title);
      const surface = node("span", undefined, "revision-cell-mark");
      surface.append(stagedArt(knot, index));
      cell.append(surface);
      body.append(cell);
    }
    col.append(head, body);
    return col;
  });
  list.replaceChildren(...cols);
  const keep = matches.find(knot => knot === gridKnot);
  if (matches.length) selectGridStep(keep ?? matches[0], keep ? gridStep : 0);
  else {
    const h = node("h1", "Knots", "knot-summary-title");
    h.id = "knot-headline";
    $("knot-summary").replaceChildren(h);
  }
  $("knot-grid-track").dispatchEvent(new Event("scroll"));
}
function openKnot(knot) {
  fromLibrary = knot.id;
  libraryScroll = readScroll();
  showLesson(knot);
}
function closeLesson() {
  current = view = null;
  lesson.hidden = true;
  library.hidden = false;
  setScroll(libraryScroll);
  (list.querySelector('[data-knot="' + fromLibrary + '"]') ?? $("knot-headline")).focus({ preventScroll: true });
}
if (embedded) bindKnotGrid();
showList();
// Honor existing bookmarks to the old standalone page without changing the URL.
if (!embedded) {
  const bookmarked = knots.find(item => item.id === location.hash.slice(1));
  if (bookmarked) openKnot(bookmarked);
}
