/** Garment choices, page elements and the selection shared by the wardrobe modules. */
import { profileFetch } from "./household.js";

/** Personal closet. The rendered mesh is an illustration, never the identity of the item. */
export const $ = (id) => document.getElementById(id);

export const shapes = [
  ["custom", "No shape", "M12 10V8a2 2 0 1 0-2-2m2 4 9 7a1 1 0 0 1-.6 1.8H3.6A1 1 0 0 1 3 17z"],
  ["base", "Shirt", "M8 4l4 2 4-2 5 3-3 5h-2v8H8v-8H6L3 7z"],
  ["pants", "Pants", "M6 4h12l2 16h-5l-3-9-3 9H4z"],
  ["fleece", "Fleece", "M8 5l2-2h4l2 2 3 2 3 11-4 1-2-6v7H8v-7l-2 6-4-1L5 7zM12 4v16"],
  ["shell", "Rain shell", "M8 6Q8 2 12 2t4 4l3 2 3 11-4 1-2-6v7H8v-7l-2 6-4-1L5 8zM10 6l2 3 2-3m-2 3v12"],
  ["vest", "Vest", "M7 4h3l2 5 2-5h3v5l2 3v8H5v-8l2-3zM12 9v11"],
  ["beanie", "Beanie", "M5 15v-2a7 7 0 1 1 14 0v2M4 15h16v4H4z"],
  ["gloves", "Gloves", "M8 20l-3-5q-2-4 0-5 1-1 3 2V6q0-2 2-2t2 2v4l1-5q1-2 3-1l-1 6 1-3q1-2 3-1l-1 7-2 7z"],
  ["boots", "Boots", "M7 4h7l1 8 5 3q1 1 1 4H3v-4l3-2zM7 8h7m-7 3h8M3 17h18"],
];

export const warmth = new Map([
  ["", "Not set"],
  ["light", "Light"],
  ["midweight", "Midweight"],
  ["warm", "Warm"],
  ["very-warm", "Very warm"],
]);

export const palette = new Map([
  ["", "Auto"],
  ["#2d3d37", "Charcoal"],
  ["#2f6487", "Blue"],
  ["#4d7168", "Green"],
  ["#894763", "Plum"],
  ["#ab5140", "Brick"],
  ["#e2b846", "Yellow"],
  ["#e3cfb3", "Sand"],
]);

export const patterns = new Map([
  ["solid", "Solid"],
  ["stripe", "Stripe"],
  ["stripes", "Stripes"],
  ["two-tone", "Two-tone"],
]);

export const cuts = new Map([
  ["short-sleeve", "Short sleeves"],
  ["long-sleeve", "Long sleeves"],
]);

export const knownShapes = new Map(shapes.map(([id, label, svg]) => [id, { label, svg }]));

export const colorPattern = /^#[0-9a-f]{6}$/i;

export const canvas = $("wardrobe-canvas");

export const sheet = $("wardrobe-sheet");

export const form = $("wardrobe-form");

export const closet = $("wardrobe-items");

export const status = $("wardrobe-status");

export const editorStatus = $("wardrobe-editor-status");

export const mainStage = canvas.parentElement;

export const editorStage = $("wardrobe-edit-stage");

export const illustration = $("wardrobe-illustration");

export const orbit = $("wardrobe-orbit");

export const photoTypes = new Set(["image/jpeg", "image/png"]);

export const photoLimit = 3 * 1024 * 1024;

export const tileButtons = new Map();

export function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

export function announce(target, text, error = false) {
  target.textContent = text;
  target.dataset.error = String(error);
}

export function icon(id) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", (knownShapes.get(id) ?? knownShapes.get("custom")).svg);
  svg.append(path);
  return svg;
}

export async function api(name, body, extraHeaders = {}) {
  const file = body instanceof Blob;
  const response = await profileFetch("./" + name, {
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": file ? body.type : "application/json", "X-Regardless-Local": "1" } : {}),
      ...extraHeaders,
    },
    ...(body ? { body: file ? body : JSON.stringify(body), method: "POST" } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof data?.error === "string" && data.error.length <= 230 ? data.error : null;
    const error = new Error(detail || "Wardrobe lookup failed (" + response.status + ").");
    error.status = response.status;
    throw error;
  }
  if (!data || typeof data !== "object") throw new Error("The server returned no wardrobe information.");
  return data;
}

export function selected() {
  return state.items?.find((item) => item.id === state.selectedId);
}

function garmentName(id) {
  return knownShapes.get(id)?.label || "No shape";
}

export function swatch(color) {
  if (typeof color !== "string" || !colorPattern.test(color)) return null;
  const bead = node("span", undefined, "wardrobe-swatch");
  bead.style.backgroundColor = color;
  bead.setAttribute("role", "img");
  bead.setAttribute("aria-label", palette.get(color.toLowerCase()) || "Color " + color.toUpperCase());
  return bead;
}

export function pieceDetails(item, includeShape = true) {
  return [
    includeShape ? garmentName(item.garment) : "",
    item.material,
    warmth.get(item.warmth),
    item.pattern && item.pattern !== "solid" ? patterns.get(item.pattern) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Values that more than one module assigns. */
export const state = {
  items: undefined,
  selectedId: undefined,
  editId: undefined,
  pending: undefined,
  wardrobeAvailable: false,
  scene: undefined,
  resize: undefined,
  drawRevision: 0,
  editColor: undefined,
  editAccentColor: undefined,
  colorMode: "base",
  descriptionRevision: 0,
  stagedPhoto: undefined,
  stagedPhotoUrl: undefined,
  removePhoto: false,
  photoRetry: false,
};
