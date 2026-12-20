import { drawCloset, drawGarment, load, updateSavedItem } from "./wardrobe-closet.js";
import { bindGarmentEditor, draft, lock, openEditor } from "./wardrobe-editor.js";
import { applyPhotoChange, bindGarmentPhotos, cleanupBlob, finishSaving, refreshEditorPhoto, resetPhoto } from "./wardrobe-photo.js";
import { $, announce, api, editorStatus, form, selected, sheet, state, status } from "./wardrobe-state.js";

bindGarmentEditor();

$("wardrobe-add").addEventListener("click", () => openEditor());

$("wardrobe-empty-add").addEventListener("click", () => openEditor());

$("wardrobe-edit").addEventListener("click", () => openEditor(selected()));

$("wardrobe-close").addEventListener("click", () => {
  if (!state.pending) sheet.close();
});

sheet.addEventListener("cancel", (event) => {
  if (state.pending) event.preventDefault();
});

sheet.addEventListener("close", () => {
  state.descriptionRevision++;
  resetPhoto();
  void drawGarment(selected());
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.pending || !state.wardrobeAvailable) return;
  const item = draft();
  if (!item.label) {
    announce(editorStatus, "Enter a name for this item.", true);
    $("wardrobe-label").focus();
    return;
  }
  lock(true);
  announce(editorStatus, "Saving item…");
  try {
    const saved = await api("saveWardrobeItem", item);
    if (!saved.id || typeof saved.label !== "string") throw new Error("The server didn’t confirm the save.");
    updateSavedItem(saved);
    if (state.stagedPhoto || state.removePhoto) {
      try {
        await applyPhotoChange(saved.id);
      } catch (error) {
        state.photoRetry = true;
        refreshEditorPhoto();
        $("wardrobe-archive").hidden = false;
        announce(editorStatus, "Item saved, but the photo change failed. " + error.message, true);
        return;
      }
    }
    finishSaving(saved.id);
  } catch (error) {
    announce(editorStatus, error.message, true);
  } finally {
    lock(false);
  }
});

$("wardrobe-archive").addEventListener("click", () => {
  $("wardrobe-archive-confirm").hidden = false;
  $("wardrobe-keep").focus();
});

$("wardrobe-keep").addEventListener("click", () => {
  $("wardrobe-archive-confirm").hidden = true;
  $("wardrobe-archive").focus();
});

$("wardrobe-confirm-archive").addEventListener("click", async () => {
  if (state.pending || !state.editId || !state.items.some((item) => item.id === state.editId)) return;
  lock(true);
  announce(editorStatus, "Archiving item…");
  try {
    const result = await api("removeWardrobeItem", { id: state.editId });
    if (result.removed !== true) throw new Error("The server didn’t confirm the archive.");
    state.items = state.items.filter((item) => item.id !== state.editId);
    sheet.close();
    drawCloset();
    $("wardrobe-add").focus();
    announce(status, "Item archived. Past observations are unchanged.");
  } catch (error) {
    announce(editorStatus, error.message, true);
  } finally {
    lock(false);
  }
});
bindGarmentPhotos();

window.addEventListener("pagehide", () => {
  cleanupBlob();
  state.resize?.disconnect();
  state.scene?.destroy();
});

void load();
