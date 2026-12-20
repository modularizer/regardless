/** Shareable local render recipes live in fragments, never in the static host's request URL. */
import { mountVisualExports, showExportPreview } from "./visual-export-controls.js";
import { personalTheme } from "./appearance.js";

const preview = document.getElementById("render-preview");
const exports = document.getElementById("render-exports");
const status = document.getElementById("render-status");
const open = document.getElementById("render-open");
const file = document.getElementById("render-file");
let stop, pending;

function reset() {
  stop?.();
  pending?.abort();
  preview.replaceChildren();
  exports.replaceChildren();
  preview.hidden = exports.hidden = true;
}

async function start() {
  if (document.documentElement.dataset.runtime !== "browser") {
    status.textContent = "This page runs in the browser-only build. Use the hosted agent gateway for server exports.";
    return;
  }
  const engine = await import("./local-visual-media.js");
  const theme = await personalTheme();
  function draw(recipe) {
    const image = document.createElement("img");
    image.alt = "Rendered visual";
    showExportPreview(image, engine.previewBrowserVisual(recipe, theme));
    preview.append(image);
    preview.hidden = exports.hidden = false;
    status.textContent = recipe.format === "mp4" && !engine.browserMp4Supported()
      ? "This browser does not support MP4 export. GIF is available."
      : "";
    stop = mountVisualExports(exports, engine, () => ({ visual: recipe, theme }), status, { primary: recipe.format });
  }
  function fromFragment() {
    reset();
    if (!location.hash) { status.textContent = "Open a render link or a component or view recipe."; return; }
    try { draw(engine.parseLocalVisualFragment(location.hash)); }
    catch (error) { status.textContent = error.message; }
  }
  open.hidden = false;
  open.addEventListener("click", () => { file.value = ""; file.click(); });
  file.addEventListener("change", async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    reset();
    const read = pending = new AbortController();
    try {
      if (selected.size > engine.maxRecipeBytes) throw new Error("This recipe is too large.");
      const recipe = JSON.parse(await selected.text());
      if (read.signal.aborted) return;
      draw(recipe?.visual ?? recipe);
    } catch (error) {
      if (!read.signal.aborted) status.textContent = error instanceof SyntaxError ? "Choose a valid JSON recipe." : error.message;
    }
  });
  window.addEventListener("hashchange", fromFragment);
  fromFragment();
}
void start().catch(() => { status.textContent = "The local renderer could not start."; });
