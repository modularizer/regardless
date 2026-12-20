/** Shared validation and snapshots for hosted and browser wardrobe records. */
const types = ["base", "pants", "fleece", "shell", "vest", "beanie", "gloves", "boots", "custom"] as const;
const warmthLevels = ["light", "midweight", "warm", "very-warm"] as const;
const patterns = ["solid", "stripe", "stripes", "two-tone"] as const;
const cuts = ["short-sleeve", "long-sleeve"] as const;
const states = ["wear", "kept", "removed", "added"] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type Garment = (typeof types)[number];
type State = (typeof states)[number];
type Warmth = (typeof warmthLevels)[number];
export type WardrobeItem = {
  id: string;
  label: string;
  garment: Garment;
  material: string;
  warmth: Warmth | null;
  color: string | null;
  accentColor: string | null;
  pattern: (typeof patterns)[number];
  cut: (typeof cuts)[number] | null;
  notes: string;
};
export type WardrobeRef = { id: string; state: State };
export type WardrobeSnapshot = WardrobeItem & { state: State };
export class WardrobeError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function obj(input: unknown, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !keys.includes(key)))
    throw new WardrobeError("Unexpected wardrobe fields.");
  return input as Record<string, unknown>;
}
export function wardrobeRefs(input: unknown): WardrobeRef[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 16) throw new WardrobeError("Select up to 16 wardrobe items per observation.");
  const ids = new Set<string>();
  return input.map((value) => {
    const { id, state } = obj(value, ["id", "state"]);
    if (typeof id !== "string" || !uuid.test(id) || ids.has(id) || typeof state !== "string" || !states.includes(state as State)) {
      throw new WardrobeError("Each selected wardrobe item must have one action.");
    }
    ids.add(id);
    return { id, state: state as State };
  });
}
export function parseWardrobeItem(input: unknown): WardrobeItem {
  const {
    id,
    label,
    garment = "custom",
    material = "",
    warmth = null,
    color = null,
    accentColor = null,
    pattern = "solid",
    cut = null,
    notes = "",
  } = obj(input, ["id", "label", "garment", "material", "warmth", "color", "accentColor", "pattern", "cut", "notes"]);
  if (
    typeof id !== "string" ||
    !uuid.test(id) ||
    typeof label !== "string" ||
    !label.trim() ||
    label.length > 80 ||
    /[\x00-\x1f\x7f]/.test(label) ||
    typeof garment !== "string" ||
    !types.includes(garment as Garment)
  )
    throw new WardrobeError("Enter an item name up to 80 characters and choose an optional shape.");
  if (
    typeof material !== "string" ||
    material.length > 100 ||
    /[\x00-\x1f\x7f]/.test(material) ||
    typeof notes !== "string" ||
    notes.length > 500 ||
    notes.includes("\0") ||
    (warmth !== null && (typeof warmth !== "string" || !warmthLevels.includes(warmth as Warmth)))
  )
    throw new WardrobeError("Use a material up to 100 characters, notes up to 500, and a listed warmth level.");
  for (const swatch of [color, accentColor])
    if (swatch !== null && (typeof swatch !== "string" || !/^#[0-9a-f]{6}$/i.test(swatch)))
      throw new WardrobeError("Choose a six-digit color swatch.");
  if (
    typeof pattern !== "string" ||
    !patterns.includes(pattern as (typeof patterns)[number]) ||
    (cut !== null && (garment !== "base" || typeof cut !== "string" || !cuts.includes(cut as (typeof cuts)[number])))
  )
    throw new WardrobeError("Choose a supported pattern or shirt sleeve.");
  return {
    id, label: label.trim(), garment: garment as Garment, material: material.trim(), warmth: warmth as Warmth | null,
    color: typeof color === "string" ? color.toLowerCase() : null,
    accentColor: typeof accentColor === "string" ? accentColor.toLowerCase() : null,
    pattern: pattern as WardrobeItem["pattern"], cut: cut as WardrobeItem["cut"], notes: notes.trim(),
  };
}
export function wardrobeItemId(input:unknown):string {
  const {id}=obj(input,["id"]);
  if(typeof id!=="string"||!uuid.test(id))throw new WardrobeError("Choose a wardrobe item.");
  return id;
}
export function snapshotWardrobe(rows:readonly WardrobeItem[],refs:readonly WardrobeRef[]):WardrobeSnapshot[] {
  const items=new Map(rows.map(row=>[row.id,row]));
  return refs.map(ref=>{
    const item=items.get(ref.id);
    if(!item)throw new WardrobeError("A selected item is no longer in your wardrobe. Remove it from the entry and try again.",409);
    return {...item,state:ref.state};
  });
}
