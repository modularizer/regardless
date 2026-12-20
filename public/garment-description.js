/** Translate clear design words into a small, editable mesh recipe. */
const names = Object.freeze({
  "navy blue": "#22355c",
  "light blue": "#92bbdf",
  "dark green": "#28533c",
  "light green": "#9fcf89",
  "forest green": "#28533c",
  "royal blue": "#345cbc",
  "royal purple": "#672c94",
  "sky blue": "#75add5",
  purple: "#743f99",
  yellow: "#f4cc53",
  blue: "#4169a1",
  green: "#558354",
  red: "#b84c4c",
  orange: "#d87947",
  pink: "#d27b9b",
  black: "#22262a",
  white: "#eeeee5",
  gray: "#777e86",
  grey: "#777e86",
  navy: "#25385a",
  cream: "#eadfbb",
  tan: "#b79b72",
  brown: "#795b49",
  teal: "#3f8581",
  burgundy: "#743947",
  gold: "#d3aa46",
  lavender: "#a192c1",
  olive: "#6d764b",
  mint: "#89bca4",
  plum: "#67345b",
  charcoal: "#444a54",
});
const shapes = [
  ["shell", /\b(?:rain[- ]?coat|rain[- ]?shell|rain[- ]?jacket|windbreaker|jacket|shell)\b/i],
  ["fleece", /\b(?:fleece|sweatshirt|sweater|hoodie)\b/i],
  ["vest", /\b(?:vest|waistcoat)\b/i],
  ["base", /\b(?:t[- ]?shirt|shirt|tee|base layer|top)\b/i],
  ["pants", /\b(?:pants|jeans|trousers|leggings)\b/i],
  ["beanie", /\b(?:beanie|knit hat|hat)\b/i],
  ["gloves", /\b(?:gloves|mittens)\b/i],
  ["boots", /\b(?:boots|shoes|sneakers)\b/i],
];
const colorPattern = new RegExp(
  "#[0-9a-f]{6}\\b|\\b(?:" +
    Object.keys(names)
      .sort((a, b) => b.length - a.length)
      .join("|") +
    ")\\b",
  "gi",
);
function normalizeColor(raw) {
  const key = raw.toLowerCase();
  return key.startsWith("#") ? key : names[key];
}
export function describeGarment(input) {
  if (typeof input !== "string" || !input.trim()) return { notice: "Describe a shape or color to start." };
  const text = input.trim().slice(0, 240);
  const shape = shapes
    .flatMap(([key, pattern]) => {
      const result = pattern.exec(text);
      return result ? [{ key, index: result.index }] : [];
    })
    .sort((a, b) => a.index - b.index)[0];
  const cut =
    shape?.key === "base" && /\blong[- ]sleeve(?:d|s)?\b/i.test(text)
      ? "long-sleeve"
      : shape?.key === "base" && /\bshort[- ]sleeve(?:d|s)?\b/i.test(text)
        ? "short-sleeve"
        : undefined;
  const colors = [...text.matchAll(colorPattern)].map((match) => ({
    color: normalizeColor(match[0]),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const band = /\b(?:stripes?|striped|two[- ]tone|color[- ]?block(?:ed)?)\b/i.exec(text);
  const pattern = band
    ? /two|block/i.test(band[0])
      ? "two-tone"
      : /stripes|striped/i.test(band[0])
        ? "stripes"
        : "stripe"
    : /\b(?:solid|plain)\b/i.test(text)
      ? "solid"
      : undefined;
  // A color stated directly before the shape is the base; a color beside
  // the stripe/panel is its accent. Unstated colors are not invented.
  const beforeShape = shape ? colors.filter((color) => color.end <= shape.index).at(-1) : undefined;
  const adjacentAccent = band
    ? colors
        .filter((color) => color !== beforeShape)
        .sort(
          (a, b) =>
            Math.min(Math.abs(a.end - band.index), Math.abs(a.start - band.index - band[0].length)) -
            Math.min(Math.abs(b.end - band.index), Math.abs(b.start - band.index - band[0].length)),
        )[0]
    : undefined;
  const base = beforeShape ?? colors.find((value) => value !== adjacentAccent) ?? (!band ? colors[0] : undefined);
  const accent = pattern && pattern !== "solid" ? (adjacentAccent ?? colors.find((value) => value !== base)) : undefined;
  const garment = shape?.key;
  const notice = garment ? undefined : "No matching shape found. Pick a similar shape or keep the item unmapped.";
  return {
    ...(garment ? { garment } : {}),
    ...(base?.color ? { color: base.color } : {}),
    ...(accent?.color ? { accentColor: accent.color } : {}),
    ...(pattern ? { pattern } : {}),
    ...(cut ? { cut } : {}),
    ...(notice ? { notice } : {}),
  };
}
