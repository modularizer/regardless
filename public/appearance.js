/** Personal browser appearance and scoped report overrides using bundled palettes only. */
import { activeProfile } from "./household.js";
const profile = activeProfile();
const storageKey = "regardless.appearance.v1" + (profile === "self-hosted" ? "" : "." + profile);
const hex = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
let active = { preset: "forest" },
  persisted = true;

function stored() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return value && typeof value.preset === "string" ? value : null;
  } catch {
    return null;
  }
}
const catalogReady = fetch(new URL("./report-art/themes.json", import.meta.url))
  .then(async (response) => {
    if (!response.ok) throw new Error("Theme catalog unavailable.");
    return response.json();
  })
  .catch(() => null);
function normalized(value, catalog) {
  const fallback = catalog.default;
  const id = typeof value === "string" ? value : value?.preset;
  const preset = catalog.themes.some((item) => item.id === id) ? id : fallback;
  return { preset, ...(id === preset && hex(value?.accent) ? { accent: value.accent.toLowerCase() } : {}) };
}
function paint(element, theme, catalog) {
  const palette = catalog.themes.find((item) => item.id === theme.preset);
  if (!palette) return;
  element.dataset.appearance = palette.id;
  element.style.setProperty("--theme-dark", palette.dark);
  element.style.setProperty("--theme-bright", palette.accent);
  element.style.setProperty("--theme-paper", palette.paper);
  element.style.setProperty("--theme-line", palette.line);
  element.style.setProperty("--theme-preview", palette.ridge);
  element.style.setProperty("--theme-accent", theme.accent ?? palette.accent);
}
export function applyReportAppearance(element, theme) {
  if (theme !== undefined)
    void catalogReady.then((catalog) => {
      if (catalog) paint(element, normalized(theme, catalog), catalog);
    });
}
const ready = catalogReady.then((catalog) => {
  if (catalog) {
    active = normalized(stored(), catalog);
    paint(document.documentElement, active, catalog);
  }
  return catalog;
});
export async function personalTheme() {
  await ready;
  return { ...active };
}

/** Bind a visual tile picker; changing a palette updates only this browser profile. */
export function setupAppearance({ onChange } = {}) {
  const sheet = document.querySelector("#appearance-sheet"),
    grid = document.querySelector("#appearance-grid");
  const status = document.querySelector("#appearance-status"),
    accent = document.querySelector("#appearance-accent");
  const reset = document.querySelector("#appearance-reset"),
    open = document.querySelector("#appearance-open");
  const buttons = new Map();
  let pending = 0;
  function display(catalog) {
    for (const [id, button] of buttons) button.setAttribute("aria-pressed", String(id === active.preset));
    accent.value = active.accent ?? catalog.themes.find((item) => item.id === active.preset).accent;
    reset.disabled = active.accent === undefined;
  }
  async function save(next, catalog) {
    const turn = ++pending;
    active = normalized(next, catalog);
    paint(document.documentElement, active, catalog);
    display(catalog);
    try {
      localStorage.setItem(storageKey, JSON.stringify(active));
      persisted = true;
    } catch {
      persisted = false;
    }
    status.textContent = persisted ? "" : "This browser can’t remember your choice after you close the page.";
    try {
      await onChange?.({ ...active });
    } catch {
      if (turn === pending) status.textContent = "Changed here. Reconnect your agent to update its render default.";
    }
  }
  open.addEventListener("click", async () => {
    sheet.showModal();
    const catalog = await ready;
    if (!catalog) {
      status.textContent = "Couldn’t load themes. Close and refresh to try again.";
      return;
    }
    if (!buttons.size) {
      for (const item of catalog.themes) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "appearance-tile";
        paint(button, { preset: item.id }, catalog);
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        img.src = new URL("./report-art/" + item.artwork + ".svg", import.meta.url).href;
        const name = document.createElement("span");
        name.textContent = item.name;
        button.append(img, name);
        buttons.set(item.id, button);
        grid.append(button);
        button.addEventListener("click", () => void save({ preset: item.id }, catalog));
      }
      accent.disabled = false;
      accent.addEventListener("change", () => void save({ ...active, accent: accent.value }, catalog));
      reset.addEventListener("click", () => void save({ preset: active.preset }, catalog));
    }
    display(catalog);
  });
}
