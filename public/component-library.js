/** Gallery of fixed, synthetic server recipes. No model HTML, private data or arbitrary links. */
import { mountVisualExports, showExportPreview } from "./visual-export-controls.js";
import { personalTheme } from "./appearance.js";

const browserOnly = document.documentElement.dataset.runtime === "browser";
let engine, localTheme, cancelExport;
const $ = (id) => document.getElementById(id);
const dialog = $("detail"),
  status = $("catalog-status"),
  groups = $("groups"),
  catalog = $("catalog");
let components = [],
  themes = [],
  filter = "",
  current,
  theme;
const node = (tag, value, cls) => {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (cls) el.className = cls;
  return el;
};
function button(text, fn, cls) {
  const el = node("button", text, cls);
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
function preview(item, width, preset, lazy) {
  const img = node("img");
  img.alt = "Sample " + item.label + " render";
  if (lazy && !engine) img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("error", () => img.replaceWith(node("small", "Preview unavailable")), { once: true });
  if (engine) {
    showExportPreview(img, engine.previewBrowserVisual({ component: item.example, width, format: "svg", ...(preset ? { theme: preset } : {}) }, localTheme));
  } else img.src = "./componentPreview?" + new URLSearchParams({ component: item.id, width: String(width), ...(preset ? { theme: preset } : {}) });
  return img;
}
function draw() {
  const categories = [...new Set(components.map((x) => x.category))];
  const tabs = [["", "All"], ...categories.map((c) => [c, c])];
  groups.replaceChildren(
    ...tabs.map(([id, label]) => {
      const el = button(label, () => {
        filter = id;
        draw();
        Array.from(groups.children)
          .find((child) => child.textContent === label)
          ?.focus();
      });
      el.setAttribute("aria-pressed", String(id === filter));
      return el;
    }),
  );
  catalog.replaceChildren();
  for (const category of categories.filter((value) => !filter || filter === value)) {
    const group = node("section", undefined, "group"),
      tiles = node("div", undefined, "tiles");
    group.append(node("h2", category), tiles);
    for (const item of components.filter((x) => x.category === category)) {
      const tile = button(undefined, () => openDetail(item), "tile"),
        art = node("div", undefined, "art");
      // The caption already provides this button's accessible name.
      const img = preview(item, 480, undefined, true);
      img.alt = "";
      art.append(img);
      const caption = node("span", undefined, "tile-caption"),
        arrow = node("b", undefined, "mini-arrow");
      arrow.setAttribute("aria-hidden", "true");
      caption.append(node("span", item.label), arrow);
      tile.append(art, caption);
      tiles.append(tile);
    }
    catalog.append(group);
  }
  const count = components.filter((x) => !filter || x.category === filter).length;
  status.textContent = count + " component" + (count === 1 ? "" : "s") + " · sample data";
}
function recipe() {
  const selected = theme ?? localTheme;
  return { visual: { format: "png", width: 560, ...(selected ? { theme: selected } : {}), component: current.example } };
}
function getUrl() {
  const { type, ...props } = current.example;
  if (browserOnly) {
    const params = new URLSearchParams({ format: "png", width: "560", component: type, props: JSON.stringify(props) });
    const selected = recipe().visual.theme;
    if (typeof selected === "string") params.set("theme", selected);
    else if (selected) params.set("theme", JSON.stringify(selected));
    return new URL("./render.html#" + params, location.href).href;
  }
  return (
    "/agentVisual?" +
    new URLSearchParams({
      format: "png",
      width: "560",
      ...(theme ? { theme } : {}),
      component: type,
      props: JSON.stringify(props),
    })
  );
}
function showDetailArt() {
  $("detail-art").replaceChildren(preview(current, 560, theme, false));
  $("recipe").textContent = JSON.stringify(recipe(), null, 2);
  $("copy-status").textContent = "";
  for (const el of $("themes").children) el.setAttribute("aria-pressed", String(el.dataset.id === (theme ?? localTheme?.preset)));
}
function openDetail(item) {
  current = item;
  theme = browserOnly ? undefined : themes[0]?.id;
  $("detail-category").textContent = item.category;
  $("detail-title").textContent = item.label;
  $("detail-description").textContent = item.description;
  $("props").replaceChildren(
    ...(Array.isArray(item.props)
      ? item.props.flatMap((prop) => [
          node("dt", prop.key + " · " + prop.type + (prop.required ? " · required" : "")),
          node("dd", prop.description),
        ])
      : []),
  );
  $("themes").replaceChildren(
    ...themes.map((preset) => {
      const pick = button(preset.name, () => {
        theme = preset.id;
        showDetailArt();
      });
      pick.dataset.id = preset.id;
      return pick;
    }),
  );
  $("themes").hidden = themes.length < 2;
  showDetailArt();
  dialog.showModal();
}
dialog.addEventListener("close", () => cancelExport?.());
dialog.querySelector(".close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    $("copy-status").textContent = "Copied.";
  } catch {
    dialog.querySelector("details").open = true;
    $("recipe").textContent = text;
    const range = document.createRange();
    range.selectNodeContents($("recipe"));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("copy-status").textContent = "Selected below. Copy to keep it.";
  }
}
$("copy-url").addEventListener("click", () => void copy(getUrl()));
$("copy-json").addEventListener("click", () => void copy(JSON.stringify(recipe(), null, 2)));
async function load() {
  let data;
  if (browserOnly) {
    [engine, localTheme] = await Promise.all([import("./local-visual-media.js"), personalTheme()]);
    data = engine.componentCatalog;
    const controls = $("local-exports");
    controls.hidden = false;
    cancelExport = mountVisualExports(controls, engine, () => ({ ...recipe(), name: "regardless-" + current.id }), $("copy-status"));
    $("copy-url").textContent = "Copy render link";
    $("component-hint").textContent = "Sample values. Copy the recipe to use your own data.";
  } else {
    const response = await fetch("./componentCatalog");
    if (!response.ok) throw new Error("Catalog unavailable");
    data = await response.json();
  }
  components = data.components.filter(
    (x) =>
      x && typeof x.id === "string" && typeof x.label === "string" && typeof x.category === "string" && typeof x.example?.type === "string",
  );
  themes = (data.themes ?? []).filter((x) => x && typeof x.id === "string" && typeof x.name === "string");
  draw();
}
load().catch(() => {
  status.textContent = "Couldn’t load the component library. Refresh to try again.";
});
