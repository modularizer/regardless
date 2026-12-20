/** Garment photos: choose, view, remove and draft a design from one. */
import { personalMedia, profileFetch } from "./household.js";
import { drawCloset, updateSavedItem } from "./wardrobe-closet.js";
import { applyDesign, lock } from "./wardrobe-editor.js";
import { $, announce, api, editorStatus, knownShapes, photoLimit, photoTypes, selected, sheet, state, status } from "./wardrobe-state.js";

export function cleanupBlob() {
  if (state.stagedPhotoUrl) URL.revokeObjectURL(state.stagedPhotoUrl);
  state.stagedPhotoUrl = undefined;
  state.stagedPhoto = undefined;
}

export function resetPhoto() {
  cleanupBlob();
  state.removePhoto = false;
  state.photoRetry = false;
  $("wardrobe-photo-file").value = "";
  $("wardrobe-photo-consent").hidden = true;
  announce($("wardrobe-photo-status"), "");
}

export function photoUrl(id) {
  return personalMedia("./wardrobePhoto/" + encodeURIComponent(id));
}

const imageRevisions = new WeakMap();
/** Use the same fetch here and for model drafts so the static runtime can read local photos. */
export function showWardrobePhoto(image, id, stagedUrl) {
  const revision = Symbol();
  imageRevisions.set(image, revision);
  if (stagedUrl) { image.src = stagedUrl; return; }
  image.removeAttribute("src");
  if (!id) return;
  void (async () => {
    try {
      const response = await profileFetch(photoUrl(id), { cache: "no-store" });
      if (!response.ok) return;
      const photo = await response.blob();
      if (imageRevisions.get(image) !== revision || (photo.type !== "image/png" && photo.type !== "image/jpeg")) return;
      const url = URL.createObjectURL(photo);
      image.src = url;
      // Decode completion releases the URL even if the selection changes mid-load.
      await image.decode().catch(() => {});
      URL.revokeObjectURL(url);
    } catch { /* The image remains blank rather than showing a previous item’s photo. */ }
  })();
}

function existingPhoto() {
  return state.items?.find((item) => item.id === state.editId)?.hasPhoto === true;
}

export function refreshEditorPhoto() {
  const preview = $("wardrobe-photo-preview");
  const src = state.stagedPhotoUrl || (existingPhoto() && !state.removePhoto ? photoUrl(state.editId) : "");
  preview.hidden = !src;
  showWardrobePhoto(preview, src ? state.editId : null, state.stagedPhotoUrl);
  $("wardrobe-remove-photo").hidden = !src && !state.removePhoto;
  $("wardrobe-remove-photo").textContent = state.removePhoto ? "Keep photo" : state.stagedPhoto ? "Clear new photo" : "Remove photo";
  $("wardrobe-build-photo").hidden = !src;
  $("wardrobe-photo-retry").hidden = !(state.photoRetry && (state.stagedPhoto || state.removePhoto));
  $("wardrobe-photo-consent").hidden = true;
}

export async function applyPhotoChange(id) {
  const hasUpload = Boolean(state.stagedPhoto);
  if (hasUpload) await api("uploadWardrobePhoto?" + new URLSearchParams({ id }), state.stagedPhoto);
  else if (state.removePhoto) await api("removeWardrobePhoto", { id });
  else return;
  const saved = state.items.find((item) => item.id === id);
  if (saved) updateSavedItem({ ...saved, hasPhoto: hasUpload });
  cleanupBlob();
  state.removePhoto = false;
  state.photoRetry = false;
}

export function finishSaving(id) {
  const item = state.items.find((entry) => entry.id === id);
  sheet.close();
  drawCloset(id);
  $("wardrobe-edit").focus();
  announce(status, (item?.label || "Item") + " saved.");
}

async function loadPhotoForDraft() {
  if (state.stagedPhoto) return state.stagedPhoto;
  const response = await profileFetch(photoUrl(state.editId), {
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Couldn’t load the attached photo.");
  return response.blob();
}

async function resizeForModel(file) {
  if (!photoTypes.has(file.type) || file.size < 1 || file.size > photoLimit) throw new Error("Choose a supported JPEG or PNG.");
  // Decode and redraw: send pixels, not original bytes, file name, EXIF or other file metadata.
  const tempUrl = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = tempUrl;
    try {
      await source.decode();
    } catch {
      throw new Error("This browser couldn’t decode that photo.");
    }
    const width = source.naturalWidth,
      height = source.naturalHeight;
    if (!width || !height || width * height > 36_000_000) throw new Error("Use a smaller photo for the draft.");
    const ratio = Math.min(1, 900 / Math.max(width, height));
    const frame = document.createElement("canvas");
    frame.width = Math.max(1, Math.round(width * ratio));
    frame.height = Math.max(1, Math.round(height * ratio));
    const ctx = frame.getContext("2d");
    if (!ctx) throw new Error("This browser couldn’t prepare the photo.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, frame.width, frame.height);
    ctx.drawImage(source, 0, 0, frame.width, frame.height);
    const result = await new Promise((resolve) => frame.toBlob(resolve, "image/jpeg", 0.84));
    if (!result || result.type !== "image/jpeg" || result.size > 2 * 1024 * 1024)
      throw new Error("This browser couldn’t prepare a smaller JPEG.");
    return result;
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

export function bindGarmentPhotos() {
  $("wardrobe-view-photo").addEventListener("click", () => {
    const item = selected();
    if (!item?.hasPhoto) return;
    const image = $("wardrobe-full-photo");
    image.alt = "Photo of " + item.label;
    showWardrobePhoto(image, item.id);
    $("wardrobe-photo-title").textContent = item.label + " · photo";
    $("wardrobe-photo-viewer").showModal();
  });

  $("wardrobe-photo-close").addEventListener("click", () => $("wardrobe-photo-viewer").close());

  $("wardrobe-choose-photo").addEventListener("click", () => $("wardrobe-photo-file").click());

  $("wardrobe-photo-file").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || state.pending) return;
    const status = $("wardrobe-photo-status");
    if (!photoTypes.has(file.type) || file.size < 1 || file.size > photoLimit) {
      announce(status, "Choose a JPEG or PNG no larger than 3 MiB.", true);
      return;
    }
    cleanupBlob();
    state.stagedPhoto = file;
    state.stagedPhotoUrl = URL.createObjectURL(file);
    state.removePhoto = false;
    refreshEditorPhoto();
    announce(status, "New photo is ready. Save the item to attach it.");
  });

  $("wardrobe-remove-photo").addEventListener("click", () => {
    if (state.pending) return;
    if (state.stagedPhoto) cleanupBlob();
    else state.removePhoto = !state.removePhoto;
    refreshEditorPhoto();
    announce($("wardrobe-photo-status"), state.removePhoto ? "The photo will be removed when you save." : "");
  });

  $("wardrobe-photo-retry").addEventListener("click", async () => {
    if (state.pending || !state.items.some((item) => item.id === state.editId)) return;
    lock(true);
    announce(editorStatus, "Retrying the photo change…");
    try {
      await applyPhotoChange(state.editId);
      finishSaving(state.editId);
    } catch (error) {
      announce(editorStatus, "Item is saved. The photo change failed. " + error.message, true);
    } finally {
      lock(false);
    }
  });

  $("wardrobe-build-photo").addEventListener("click", () => {
    if (state.pending || (!state.stagedPhoto && !(existingPhoto() && !state.removePhoto))) return;
    $("wardrobe-photo-consent").hidden = false;
    $("wardrobe-photo-cancel-build").focus();
  });

  $("wardrobe-photo-cancel-build").addEventListener("click", () => {
    $("wardrobe-photo-consent").hidden = true;
    $("wardrobe-build-photo").focus();
  });

  $("wardrobe-photo-confirm-build").addEventListener("click", async () => {
    const file = state.stagedPhoto;
    if (state.pending || $("wardrobe-photo-consent").hidden || (!file && !(existingPhoto() && !state.removePhoto))) return;
    const status = $("wardrobe-photo-status");
    $("wardrobe-photo-consent").hidden = true;
    lock(true);
    announce(status, "Drafting a design from the photo…");
    try {
      const reduced = await resizeForModel(await loadPhotoForDraft());
      const response = await api("draftGarmentPhoto", reduced, { "X-Regardless-Photo-Consent": "1" });
      if (!response.design || !knownShapes.has(response.design.garment)) throw new Error("The model didn’t return a supported design.");
      applyDesign(response.design);
      announce(status, response.notice || "Design drafted. Edit it before saving.");
    } catch (error) {
      announce(status, error.message, true);
    } finally {
      lock(false);
    }
  });
}
