/** Saved garments and the selected garment's picture. */
import { openEditor } from "./wardrobe-editor.js";
import { showWardrobePhoto } from "./wardrobe-photo.js";
import {
  $,
  announce,
  api,
  canvas,
  closet,
  colorPattern,
  cuts,
  editorStage,
  icon,
  illustration,
  knownShapes,
  mainStage,
  node,
  orbit,
  patterns,
  pieceDetails,
  selected,
  sheet,
  state,
  status,
  swatch,
  tileButtons,
} from "./wardrobe-state.js";

function showIllustration(item, reason) {
  canvas.hidden = true;
  orbit.hidden = true;
  illustration.hidden = false;
  illustration.replaceChildren(icon(item?.garment ?? "custom"), node("p", reason));
}

export async function drawGarment(item, editor = false) {
  const revision = ++state.drawRevision;
  const garment = item?.garment ?? "custom";
  const mapped = garment !== "custom" && knownShapes.has(garment);
  const host = editor ? editorStage : mainStage;
  if (canvas.parentElement !== host) host.prepend(canvas);
  canvas.hidden = !mapped;
  if (editor) editorStage.hidden = !mapped;
  else {
    editorStage.hidden = true;
    orbit.hidden = !mapped;
    illustration.hidden = mapped;
  }
  if (!mapped) {
    if (!editor) showIllustration(item, "No 3D shape assigned");
    return;
  }
  try {
    if (!state.scene) {
      const { mountOutfitScene } = await import("./outfit-scene.js");
      if (revision !== state.drawRevision) return;
      state.scene ??= mountOutfitScene(canvas, () => {});
      if (!state.scene) throw new Error("Graphics unavailable");
      state.resize ??= new ResizeObserver(() => state.scene?.draw());
      state.resize.observe(canvas);
    }
    const colors = colorPattern.test(item?.color ?? "") ? { [garment]: item.color } : {};
    const designs = {
      [garment]: {
        accentColor: colorPattern.test(item?.accentColor ?? "") ? item.accentColor : undefined,
        pattern: patterns.has(item?.pattern) ? item.pattern : undefined,
        cut: garment === "base" && cuts.has(item?.cut) ? item.cut : undefined,
      },
    };
    state.scene.update({ [garment]: "wear" }, colors, designs);
    state.scene.draw();
  } catch {
    if (revision !== state.drawRevision) return;
    canvas.hidden = true;
    if (editor) editorStage.hidden = true;
    else showIllustration(item, "3D preview unavailable");
  }
}

function pick(id) {
  state.selectedId = id;
  const item = selected();
  if (!item) return;
  for (const [key, button] of tileButtons) button.setAttribute("aria-pressed", String(key === id));
  $("wardrobe-selected").textContent = item.label;
  const detail = $("wardrobe-preview-meta");
  detail.textContent = pieceDetails(item);
  const dot = swatch(item.color);
  if (dot) detail.prepend(dot);
  $("wardrobe-preview-notes").textContent = item.notes || "";
  $("wardrobe-view-photo").hidden = item.hasPhoto !== true;
  const thumb = $("wardrobe-photo-thumb");
  showWardrobePhoto(thumb, item.hasPhoto ? item.id : null);
  if (!sheet.open) void drawGarment(item);
}

export function drawCloset(preferred) {
  const empty = !state.items.length;
  $("wardrobe-empty").hidden = !empty;
  $("wardrobe-layout").hidden = empty;
  closet.replaceChildren();
  tileButtons.clear();
  if (empty) {
    state.selectedId = undefined;
    void drawGarment(undefined);
    return;
  }
  $("wardrobe-count").textContent = state.items.length + (state.items.length === 1 ? " item" : " items");
  for (const item of state.items) {
    const button = node("button", undefined, "wardrobe-tile");
    button.type = "button";
    const type = knownShapes.has(item.garment) ? item.garment : "custom";
    const thumb = node("span", undefined, "wardrobe-item-icon wardrobe-" + type);
    thumb.append(icon(type));
    const label = node("strong", item.label);
    const meta = node("small", pieceDetails(item));
    const dot = swatch(item.color);
    if (dot) meta.prepend(dot);
    button.append(thumb, label, meta);
    button.addEventListener("click", () => {
      if (item.id === state.selectedId) openEditor(item);
      else pick(item.id);
    });
    tileButtons.set(item.id, button);
    closet.append(button);
  }
  pick(state.items.some((row) => row.id === preferred) ? preferred : state.items[0].id);
}

export async function load() {
  try {
    const data = await api("myWardrobe");
    if (!Array.isArray(data.items)) throw new Error("The server returned no item list.");
    state.items = data.items;
    state.wardrobeAvailable = true;
    $("wardrobe-add").disabled = false;
    drawCloset(state.selectedId);
    announce(status, "");
  } catch (error) {
    state.wardrobeAvailable = false;
    $("wardrobe-add").disabled = true;
    announce(
      status,
      [403, 404, 503].includes(error.status) ? "Open Regardless with the local archive enabled to use your wardrobe." : error.message,
      true,
    );
  }
}

export function updateSavedItem(item) {
  const i = state.items.findIndex((entry) => entry.id === item.id);
  if (i < 0) state.items.push(item);
  else state.items.splice(i, 1, item);
}
