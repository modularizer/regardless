/** Illustrated outfit choices for a log entry. */
import { outfitWardrobe } from "./personal-wardrobe.js";
import { dialog, garments, get, node, outfitFields, shared } from "./personal-weather-state.js";

let outfitScene,
  outfitResize,
  outfitMount = 0;

const outfitGarmentButtons = new Map();

const outfitStateButtons = new Map();

export const outfitInput = (key) => get("personal-weather-" + key);

function outfitStatusInFields(label) {
  const type = label.toLowerCase();
  return outfitFields.find(([, , key]) =>
    outfitInput(key)
      .value.split(/[,;\n]/)
      .some((item) => item.trim().toLowerCase() === type),
  )?.[0];
}

function removeOutfitWord(raw, label) {
  const type = label.toLowerCase();
  // Only remove the exact list item. Don't normalize or split names with spaces,
  // or rewrite sentences that merely mention the same garment.
  const parts = raw.split(/([,;\n])/);
  let removedFirst = false;
  for (let index = parts.length - 1; index >= 0; index -= 2) {
    if (parts[index].trim().toLowerCase() === type) {
      if (index > 0) parts.splice(index - 1, 2);
      else {
        parts.splice(0, 2);
        removedFirst = true;
      }
    }
  }
  const result = parts.join("");
  return removedFirst ? result.trimStart() : result;
}

export function paintOutfit() {
  const states = {},
    colors = {},
    designs = {};
  for (const [id, label] of garments) {
    const own = [...outfitWardrobe.values()].filter((item) => item.garment === id);
    const generic = outfitStatusInFields(label);
    const preferred = own.find((item) => item.id === shared.wardrobeTarget?.id && item.state !== "removed");
    const active = preferred ?? own.find((item) => item.state !== "removed");
    const removed = own.find((item) => item.id === shared.wardrobeTarget?.id) ?? own[0];
    const visibleItem = active ?? (!generic || generic === "removed" ? removed : undefined);
    const state = visibleItem?.state ?? generic;
    if (state) states[id] = state;
    if (/^#[a-f0-9]{6}$/i.test(visibleItem?.color ?? "")) colors[id] = visibleItem.color;
    if (visibleItem) designs[id] = { pattern: visibleItem.pattern, accentColor: visibleItem.accentColor, cut: visibleItem.cut };
    const button = outfitGarmentButtons.get(id);
    button.setAttribute("aria-pressed", String(id === shared.selectedGarment));
    button.dataset.state = state ?? "none";
    button.querySelector("small").textContent = own.length
      ? own.length === 1
        ? own[0].label
        : own.length + " named items"
      : (outfitFields.find(([value]) => value === state)?.[1] ?? "Not logged");
  }
  const genericName = garments.find(([id]) => id === shared.selectedGarment)[1];
  const name = shared.wardrobeTarget?.label ?? genericName;
  const selection = shared.wardrobeTarget ? outfitWardrobe.get(shared.wardrobeTarget.id)?.state : outfitStatusInFields(genericName);
  get("personal-outfit-selected").textContent = name;
  get("personal-wardrobe-open").textContent = shared.wardrobeTarget ? "Switch item" : "My items";
  get("personal-wardrobe-open").setAttribute("aria-label", "Choose a named item for " + genericName);
  for (const [state, button] of outfitStateButtons) {
    if (state === "clear") button.disabled = !selection;
    else button.setAttribute("aria-pressed", String(state === selection));
  }
  const count = outfitWardrobe.size + garments.filter(([, label]) => outfitStatusInFields(label)).length;
  get("personal-outfit-count").textContent = count === 0 ? "No items logged" : count === 1 ? "1 item logged" : count + " items logged";
  outfitScene?.update(states, colors, designs);
  outfitScene?.draw();
}

function pickOutfitGarment(id) {
  if (!outfitGarmentButtons.has(id)) return;
  if (shared.selectedGarment !== id) shared.wardrobeTarget = undefined;
  shared.selectedGarment = id;
  const name = garments.find(([key]) => key === id)[1];
  get("personal-outfit-status").textContent = "Selected " + name + ".";
  paintOutfit();
}

function setOutfitState(next) {
  if (shared.wardrobeTarget) {
    if (next === "clear") outfitWardrobe.delete(shared.wardrobeTarget.id);
    else if (!outfitWardrobe.has(shared.wardrobeTarget.id) && outfitWardrobe.size >= 16) {
      get("personal-outfit-status").textContent = "You can log up to 16 named items. Clear one to add another.";
      return;
    } else outfitWardrobe.set(shared.wardrobeTarget.id, { ...shared.wardrobeTarget, state: next });
    get("personal-outfit-status").textContent =
      shared.wardrobeTarget.label + " · " + (outfitFields.find(([value]) => value === next)?.[1] ?? "cleared");
    paintOutfit();
    return;
  }
  const label = garments.find(([id]) => id === shared.selectedGarment)[1];
  const changes = outfitFields.map(([state, , key]) => {
    const input = outfitInput(key);
    let text = removeOutfitWord(input.value, label);
    if (state === next) text = text.trim() ? text.trimEnd() + ", " + label : label;
    return { input, text };
  });
  if (changes.some(({ input, text }) => text.length > input.maxLength)) {
    get("personal-outfit-status").textContent = "That clothing field is full. Shorten it below to add " + label + ".";
    return;
  }
  for (const { input, text } of changes) input.value = text;
  const status = outfitFields.find(([state]) => state === next)?.[1];
  get("personal-outfit-status").textContent = status ? label + " · " + status : label + " cleared.";
  paintOutfit();
}

export function makeOutfitControls() {
  const svgNS = "http://www.w3.org/2000/svg";
  for (const [id, name, drawing] of garments) {
    const button = node("button", "", "outfit-garment");
    button.type = "button";
    const icon = document.createElementNS(svgNS, "svg");
    const path = document.createElementNS(svgNS, "path");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    path.setAttribute("d", drawing);
    icon.append(path);
    const text = node("span", "");
    text.append(node("strong", name), node("small", "Not logged"));
    button.append(icon, text);
    button.addEventListener("click", () => pickOutfitGarment(id));
    outfitGarmentButtons.set(id, button);
    get("personal-outfit-garments").append(button);
  }
  for (const [state, label] of [...outfitFields, ["clear", "Clear"]]) {
    const button = node("button", label, "outfit-state");
    button.type = "button";
    button.dataset.state = state;
    button.addEventListener("click", () => setOutfitState(state));
    outfitStateButtons.set(state, button);
    get("personal-outfit-states").append(button);
  }
  for (const [, , key] of outfitFields) outfitInput(key).addEventListener("input", paintOutfit);
}

export function stopOutfit() {
  outfitMount++;
  outfitResize?.disconnect();
  outfitResize = undefined;
  outfitScene?.destroy();
  outfitScene = undefined;
}

export async function startOutfit() {
  stopOutfit();
  shared.selectedGarment = "base";
  const mount = outfitMount;
  paintOutfit();
  const canvas = get("personal-outfit-canvas");
  const note = get("personal-outfit-stage-note");
  note.hidden = true;
  canvas.hidden = false;
  get("personal-outfit-orbit-hint").hidden = false;
  get("personal-outfit-status").textContent = "Pick a garment, then choose what you did with it.";
  try {
    const { mountOutfitScene } = await import("./outfit-scene.js");
    if (mount !== outfitMount || !dialog().open || shared.kind !== "observation") return;
    outfitScene = mountOutfitScene(canvas, pickOutfitGarment);
    if (!outfitScene) throw new Error("3D unavailable");
    paintOutfit();
    outfitResize = new ResizeObserver(() => outfitScene?.draw());
    outfitResize.observe(canvas);
  } catch {
    if (mount !== outfitMount) return;
    canvas.hidden = true;
    get("personal-outfit-orbit-hint").hidden = true;
    note.textContent = "3D preview unavailable. You can still log outfits below.";
    note.hidden = false;
  }
}
