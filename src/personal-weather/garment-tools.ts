/** Reviewed mesh recipes. The renderer remains the only geometry executor. */
import { WardrobeError } from "./wardrobe-domain.js";
export const garmentTemplates = [
  {
    garment: "base",
    label: "Shirt",
    starter: { garment: "base", cut: "short-sleeve", pattern: "solid", color: "#ebcc96" },
    features: ["torso", "short or long sleeves", "stripe or color block"],
  },
  {
    garment: "pants",
    label: "Pants",
    starter: { garment: "pants", pattern: "solid", color: "#424f56" },
    features: ["two separate legs", "stripe or color block"],
  },
  {
    garment: "fleece",
    label: "Fleece",
    starter: { garment: "fleece", pattern: "solid", color: "#dd8e43" },
    features: ["zip", "long sleeves", "stripe or color block"],
  },
  {
    garment: "shell",
    label: "Rain shell",
    starter: { garment: "shell", pattern: "two-tone", color: "#3b8979", accentColor: "#255b53" },
    features: ["structured collar", "zip", "long sleeves", "stripe or color block"],
  },
  {
    garment: "vest",
    label: "Vest",
    starter: { garment: "vest", pattern: "solid", color: "#b9614a" },
    features: ["zip", "no sleeves", "stripe or color block"],
  },
  {
    garment: "beanie",
    label: "Beanie",
    starter: { garment: "beanie", pattern: "solid", color: "#a04d3e" },
    features: ["knit cap", "band"],
  },
  { garment: "gloves", label: "Gloves", starter: { garment: "gloves", pattern: "solid", color: "#647897" }, features: ["pair", "cuffs"] },
  {
    garment: "boots",
    label: "Boots",
    starter: { garment: "boots", pattern: "solid", color: "#64564c" },
    features: ["pair", "sole", "laces"],
  },
] as const;
export const garmentPatterns = ["solid", "stripe", "stripes", "two-tone"] as const;
export const sleeveCuts = ["short-sleeve", "long-sleeve"] as const;
export function checkGarmentRecipe(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WardrobeError("Choose a garment recipe.");
  const r = input as Record<string, unknown>;
  if (Object.keys(r).some((key) => !["garment", "color", "accentColor", "pattern", "cut"].includes(key)))
    throw new WardrobeError("The recipe contains an unsupported control.");
  const { garment, pattern = "solid", cut = null, color = null, accentColor = null } = r;
  const template = garmentTemplates.find((t) => t.garment === garment);
  if (!template && garment !== "custom") throw new WardrobeError("Choose a known template or leave the item unmapped.");
  if (typeof pattern !== "string" || !(garmentPatterns as readonly string[]).includes(pattern))
    throw new WardrobeError("Choose a known fabric pattern.");
  if (cut !== null && (garment !== "base" || typeof cut !== "string" || !(sleeveCuts as readonly string[]).includes(cut)))
    throw new WardrobeError("The sleeve option is for the shirt template.");
  function swatch(value: unknown) {
    if (value === null) return undefined;
    if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) throw new WardrobeError("Use a six-digit hex color.");
    return value.toLowerCase();
  }
  const base = swatch(color),
    accent = swatch(accentColor);
  return {
    template: template?.label ?? null,
    renderable: Boolean(template),
    recipe: {
      garment: template?.garment ?? "custom",
      pattern,
      ...(cut ? { cut } : {}),
      ...(base ? { color: base } : {}),
      ...(accent ? { accentColor: accent } : {}),
    },
  };
}
