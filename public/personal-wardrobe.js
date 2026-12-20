/** Choose owned garments for a log entry. */
import { profileFetch } from "./household.js";
import { paintOutfit } from "./personal-outfit.js";
import { showLogEditor, showLogOverview } from "./personal-weather-editor.js";
import { garments, get, node, outfitFields, shared } from "./personal-weather-state.js";

export const outfitWardrobe = new Map();

let wardrobeEdit,
  wardrobeBusy = false,
  wardrobeAll = false,
  ownedItems = [];

const wardrobeControl = (name) => get("personal-wardrobe-" + name);

async function wardrobeSend(path, body, signal) {
  const fetchOptions = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", "X-Regardless-Local": "1" },
        body: JSON.stringify(body),
      }
    : { cache: "no-store", headers: { Accept: "application/json" } };
  const response = await profileFetch("./" + path, { ...fetchOptions, signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "Couldn’t access your wardrobe.");
  return data;
}

function wardrobeNotice(message) {
  wardrobeControl("status").textContent = message;
}

function showNamedItem(item) {
  shared.wardrobeTarget = item;
  if (item.garment !== "custom") shared.selectedGarment = item.garment;
  showLogOverview();
  paintOutfit();
  get("personal-outfit-status").textContent =
    item.label + (item.garment === "custom" ? " · This item is logged without a 3D shape." : " · Choose how you wore it.");
}

function editOwnedItem(item) {
  wardrobeEdit = item ?? { id: crypto.randomUUID(), garment: shared.selectedGarment, label: "" };
  wardrobeControl("edit").hidden = false;
  wardrobeControl("name").value = wardrobeEdit.label;
  wardrobeControl("name").focus();
}

function wardButton(label, fn) {
  const button = node("button", label, "secondary");
  button.type = "button";
  button.addEventListener("click", fn);
  return button;
}

function drawWardrobe() {
  const items = ownedItems.filter((item) => wardrobeAll || item.garment === shared.selectedGarment);
  const list = wardrobeControl("items");
  list.replaceChildren();
  wardrobeControl("generic").textContent = "Use generic " + garments.find(([id]) => id === shared.selectedGarment)[1].toLowerCase();
  if (!items.length) list.append(node("p", wardrobeAll ? "Your wardrobe is empty." : "No named items for this type yet.", "muted"));
  wardrobeControl("all").setAttribute("aria-pressed", String(wardrobeAll));
  wardrobeControl("all").textContent = wardrobeAll ? "Selected type only" : "All my items";
  for (const item of items) {
    const row = node("div", "", "wardrobe-row");
    const logged = outfitWardrobe.get(item.id)?.state;
    row.append(
      wardButton(item.label + (logged ? " · " + outfitFields.find(([state]) => state === logged)?.[1] : ""), () => showNamedItem(item)),
    );
    const rename = wardButton("Rename", () => editOwnedItem(item));
    rename.setAttribute("aria-label", "Rename " + item.label);
    const remove = wardButton("Remove", () => {
      if (wardrobeBusy) return;
      confirmation.hidden = false;
      confirmation.querySelector("button").focus();
    });
    remove.setAttribute("aria-label", "Remove " + item.label);
    row.append(rename, remove);
    const confirmation = node("div", "", "wardrobe-confirm");
    confirmation.hidden = true;
    confirmation.append(node("p", "Remove this item from your wardrobe? Past entries keep its name."));
    confirmation.append(
      wardButton("Remove item", () => void deleteOwnedItem(item)),
      wardButton("Keep item", () => {
        confirmation.hidden = true;
        remove.focus();
      }),
    );
    list.append(row);
    if (wardrobeAll) {
      const type = garments.find(([id]) => id === item.garment)?.[1] ?? "Custom · no 3D shape";
      list.append(
        node("p", [type, item.material, item.warmth?.replaceAll("-", " ")].filter(Boolean).join(" · "), "wardrobe-item-meta muted"),
      );
    }
    list.append(confirmation);
  }
}

async function refreshWardrobe() {
  shared.wardrobeRequest?.abort();
  const active = new AbortController();
  shared.wardrobeRequest = active;
  ownedItems = [];
  drawWardrobe();
  wardrobeNotice("Loading your items…");
  try {
    const data = await wardrobeSend("myWardrobe", undefined, active.signal);
    if (shared.wardrobeRequest !== active || shared.editing !== "wardrobe") return;
    ownedItems = Array.isArray(data?.items)
      ? data.items.filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.label === "string" &&
            (item.garment === "custom" || garments.some(([id]) => id === item.garment)),
        )
      : [];
    drawWardrobe();
    wardrobeNotice("");
  } catch (error) {
    if (shared.wardrobeRequest === active && !active.signal.aborted) wardrobeNotice(error.message);
  } finally {
    if (shared.wardrobeRequest === active) shared.wardrobeRequest = undefined;
  }
}

async function saveOwnedItem() {
  if (!wardrobeEdit || wardrobeBusy || shared.editing !== "wardrobe") return;
  const label = wardrobeControl("name").value.trim();
  if (!label) {
    wardrobeNotice("Name your item first.");
    wardrobeControl("name").focus();
    return;
  }
  const { id, garment, material, warmth, notes, color, accentColor, pattern, cut } = wardrobeEdit;
  const item = {
    id,
    garment,
    label,
    ...(material ? { material } : {}),
    ...(warmth ? { warmth } : {}),
    ...(notes ? { notes } : {}),
    ...(color ? { color } : {}),
    ...(accentColor ? { accentColor } : {}),
    ...(pattern ? { pattern } : {}),
    ...(cut ? { cut } : {}),
  };
  wardrobeBusy = true;
  wardrobeControl("save").disabled = true;
  wardrobeNotice("Saving item…");
  try {
    await wardrobeSend("saveWardrobeItem", item);
    if (shared.editing !== "wardrobe") return;
    wardrobeEdit = undefined;
    wardrobeControl("edit").hidden = true;
    const current = outfitWardrobe.get(item.id);
    if (current) outfitWardrobe.set(item.id, { ...item, state: current.state });
    if (shared.wardrobeTarget?.id === item.id) shared.wardrobeTarget = item;
    await refreshWardrobe();
    wardrobeNotice("Item saved. Select it to use it in this entry.");
  } catch (error) {
    if (shared.editing === "wardrobe") wardrobeNotice(error.message);
  } finally {
    wardrobeBusy = false;
    wardrobeControl("save").disabled = false;
  }
}

async function deleteOwnedItem(item) {
  if (wardrobeBusy || shared.editing !== "wardrobe") return;
  wardrobeBusy = true;
  try {
    await wardrobeSend("removeWardrobeItem", { id: item.id });
    if (shared.editing !== "wardrobe") return;
    outfitWardrobe.delete(item.id);
    if (shared.wardrobeTarget?.id === item.id) shared.wardrobeTarget = undefined;
    await refreshWardrobe();
    wardrobeNotice("Item removed. Past entries are unchanged.");
  } catch (error) {
    if (shared.editing === "wardrobe") wardrobeNotice(error.message);
  } finally {
    wardrobeBusy = false;
  }
}

export function bindWardrobe() {
  wardrobeControl("open").addEventListener("click", () => {
    showLogEditor("wardrobe", wardrobeControl("open"));
    wardrobeControl("edit").hidden = true;
    wardrobeEdit = undefined;
    wardrobeAll = shared.wardrobeTarget?.garment === "custom";
    void refreshWardrobe();
  });
  wardrobeControl("generic").addEventListener("click", () => {
    shared.wardrobeTarget = undefined;
    showLogOverview();
    paintOutfit();
  });
  wardrobeControl("add").addEventListener("click", () => editOwnedItem());
  wardrobeControl("all").addEventListener("click", () => {
    wardrobeAll = !wardrobeAll;
    drawWardrobe();
  });
  wardrobeControl("cancel").addEventListener("click", () => {
    wardrobeEdit = undefined;
    wardrobeControl("edit").hidden = true;
    wardrobeControl("add").focus();
  });
  wardrobeControl("save").addEventListener("click", () => void saveOwnedItem());
  wardrobeControl("name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void saveOwnedItem();
    }
  });
}
