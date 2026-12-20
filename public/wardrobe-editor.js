/** Garment editor: shape, warmth, pattern, cut, color and described designs. */
import { drawGarment } from "./wardrobe-closet.js";
import { refreshEditorPhoto, resetPhoto } from "./wardrobe-photo.js";
import {
  $,
  announce,
  colorPattern,
  cuts,
  editorStatus,
  form,
  icon,
  knownShapes,
  node,
  palette,
  patterns,
  shapes,
  sheet,
  state,
  warmth,
} from "./wardrobe-state.js";

function option(name, key, contents, cls = "wardrobe-option") {
  const label = node("label", undefined, cls);
  const choice = node("input");
  choice.type = "radio";
  choice.name = name;
  choice.value = key;
  const face = node("span");
  face.append(...contents);
  label.append(choice, face);
  return label;
}

function applyRadio(name, value) {
  for (const choice of form.querySelectorAll(`input[name="${name}"]`)) choice.checked = choice.value === value;
}

export function draft() {
  const fields = new FormData(form);
  const result = {
    id: state.editId,
    label: String(fields.get("label") ?? "").trim(),
    garment: String(fields.get("garment") ?? "custom"),
    material: String(fields.get("material") ?? "").trim(),
    warmth: String(fields.get("warmth") ?? ""),
    notes: String(fields.get("notes") ?? "").trim(),
  };
  for (const key of ["material", "warmth", "notes"]) if (!result[key]) delete result[key];
  if (state.editColor && colorPattern.test(state.editColor)) result.color = state.editColor.toLowerCase();
  const pattern = fields.get("pattern"),
    cut = fields.get("cut");
  if (patterns.has(pattern)) result.pattern = pattern;
  if (result.garment === "base" && cuts.has(cut)) result.cut = cut;
  if (state.editAccentColor && colorPattern.test(state.editAccentColor) && result.pattern !== "solid")
    result.accentColor = state.editAccentColor.toLowerCase();
  return result;
}

function normalizeColor(newColor) {
  return colorPattern.test(newColor ?? "") ? newColor.toLowerCase() : "";
}

function paintColorSettings() {
  const fields = new FormData(form);
  const accentEnabled = fields.get("pattern") !== "solid";
  if (!accentEnabled) state.colorMode = "base";
  $("wardrobe-color-modes").hidden = !accentEnabled;
  $("wardrobe-cut-field").hidden = fields.get("garment") !== "base";
  $("wardrobe-color-base").setAttribute("aria-pressed", String(state.colorMode === "base"));
  $("wardrobe-color-accent").setAttribute("aria-pressed", String(state.colorMode === "accent"));
  const activeColor = state.colorMode === "accent" ? state.editAccentColor : state.editColor;
  applyRadio("color", activeColor);
  $("wardrobe-color-picker").value = activeColor || (state.colorMode === "accent" ? "#e2b846" : "#4d7168");
}

function setEditColor(newColor) {
  if (state.colorMode === "accent") state.editAccentColor = normalizeColor(newColor);
  else state.editColor = normalizeColor(newColor);
  paintColorSettings();
}

export function openEditor(item) {
  if (!state.wardrobeAvailable || sheet.open) return;
  state.editId = item?.id ?? crypto.randomUUID();
  $("wardrobe-sheet-title").textContent = item ? "Edit item" : "Add an item";
  $("wardrobe-label").value = item?.label ?? "";
  $("wardrobe-material").value = item?.material ?? "";
  $("wardrobe-notes").value = item?.notes ?? "";
  applyRadio("garment", knownShapes.has(item?.garment) ? item.garment : "custom");
  applyRadio("warmth", item?.warmth ?? "");
  applyRadio("pattern", patterns.has(item?.pattern) ? item.pattern : "solid");
  applyRadio("cut", cuts.has(item?.cut) ? item.cut : "short-sleeve");
  state.editColor = normalizeColor(item?.color);
  state.editAccentColor = normalizeColor(item?.accentColor);
  state.colorMode = "base";
  paintColorSettings();
  $("wardrobe-description").value = "";
  announce($("wardrobe-describe-status"), "");
  resetPhoto();
  refreshEditorPhoto();
  $("wardrobe-archive").hidden = !item;
  $("wardrobe-archive-confirm").hidden = true;
  announce(editorStatus, "");
  sheet.showModal();
  $("wardrobe-label").focus();
  void drawGarment(draft(), true);
}

export function lock(flag) {
  state.pending = flag;
  for (const id of [
    "wardrobe-close",
    "wardrobe-save",
    "wardrobe-archive",
    "wardrobe-keep",
    "wardrobe-confirm-archive",
    "wardrobe-describe",
    "wardrobe-choose-photo",
    "wardrobe-remove-photo",
    "wardrobe-build-photo",
    "wardrobe-photo-retry",
    "wardrobe-photo-cancel-build",
    "wardrobe-photo-confirm-build",
  ])
    $(id).disabled = flag;
}

export function applyDesign(suggestion) {
  if (knownShapes.has(suggestion.garment)) applyRadio("garment", suggestion.garment);
  if (patterns.has(suggestion.pattern)) applyRadio("pattern", suggestion.pattern);
  if (cuts.has(suggestion.cut)) applyRadio("cut", suggestion.cut);
  if (normalizeColor(suggestion.color)) state.editColor = normalizeColor(suggestion.color);
  if (normalizeColor(suggestion.accentColor)) state.editAccentColor = normalizeColor(suggestion.accentColor);
  paintColorSettings();
  void drawGarment(draft(), true);
}

async function describe() {
  if (!sheet.open || state.pending) return;
  const revision = ++state.descriptionRevision;
  const status = $("wardrobe-describe-status");
  const text = $("wardrobe-description").value.trim();
  if (!text) {
    announce(status, "Describe a shape, color, or pattern first.", true);
    return;
  }
  try {
    const { describeGarment } = await import("./garment-description.js");
    if (revision !== state.descriptionRevision || !sheet.open) return;
    const suggestion = describeGarment(text);
    applyDesign(suggestion);
    const hasPreview = draft().garment !== "custom";
    announce(
      status,
      suggestion.notice ??
        (hasPreview ? "Preview updated. Nothing is saved yet." : "No matching shape. You can still save this item with your own name."),
    );
  } catch {
    if (revision === state.descriptionRevision)
      announce(status, "Couldn’t interpret that description. Choose a shape or color below.", true);
  }
}

export function bindGarmentEditor() {
  for (const [id, name] of shapes) $("wardrobe-shapes").append(option("garment", id, [icon(id), node("b", name)]));

  for (const [id, name] of warmth) $("wardrobe-warmth").append(option("warmth", id, [document.createTextNode(name)]));

  for (const [id, name] of patterns) $("wardrobe-patterns").append(option("pattern", id, [document.createTextNode(name)]));

  for (const [id, name] of cuts) $("wardrobe-cuts").append(option("cut", id, [document.createTextNode(name)]));

  for (const [hex, name] of palette) {
    const label = option("color", hex, hex ? [] : [document.createTextNode(name)], "wardrobe-color");
    label.title = name;
    label.querySelector("input").setAttribute("aria-label", name);
    if (hex) label.querySelector("span").style.backgroundColor = hex;
    $("wardrobe-colors").append(label);
  }

  form.addEventListener("change", (event) => {
    if (event.target.name === "color") setEditColor(event.target.value);
    if (["garment", "color", "pattern", "cut"].includes(event.target.name)) {
      paintColorSettings();
      void drawGarment(draft(), true);
    }
  });

  $("wardrobe-color-picker").addEventListener("input", (event) => {
    setEditColor(event.target.value);
    void drawGarment(draft(), true);
  });

  for (const mode of ["base", "accent"])
    $("wardrobe-color-" + mode).addEventListener("click", () => {
      state.colorMode = mode;
      paintColorSettings();
    });

  $("wardrobe-describe").addEventListener("click", () => void describe());

  $("wardrobe-description").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void describe();
    }
  });
}
