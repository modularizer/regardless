/** Licensed local Lucide geometry, converted to small alphabetized SVG sprites. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const source = dirname(require.resolve("lucide-static/package.json"));
const read = (file: string) => readFileSync(join(source, file), "utf8");
const geometry: unknown = JSON.parse(read("icon-nodes.json"));
const keywordMap: unknown = JSON.parse(read("tags.json"));
const namePattern = /^[a-z][a-z0-9-]{0,39}$/;
const groupFields: Readonly<Record<string, readonly string[]>> = {
  path: ["d"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r", "fill"],
  line: ["x1", "y1", "x2", "y2"],
  ellipse: ["cx", "cy", "rx", "ry"],
  polyline: ["points"],
};
const categories = [
  {
    name: "Weather & Outdoors",
    clues: [
      "weather",
      "snow",
      "rain",
      "cloud",
      "forest",
      "mountain",
      "sun",
      "moon",
      "outdoors",
      "hiking",
      "nature",
      "climate",
      "temperature",
      "storm",
      "wildlife",
      "terrain",
    ],
  },
  {
    name: "Places & Travel",
    clues: [
      "map",
      "navigation",
      "travel",
      "building",
      "architecture",
      "city",
      "landmark",
      "accommodation",
      "transport",
      "compass",
      "location",
      "vehicle",
      "flag",
      "camping",
      "route",
      "tourism",
      "destination",
    ],
  },
  {
    name: "Sports & Activities",
    clues: [
      "sport",
      "fitness",
      "workout",
      "exercise",
      "recreation",
      "hobby",
      "game",
      "bike",
      "cycling",
      "skiing",
      "skating",
      "trails",
      "outdoor activity",
      "footwear",
      "ball",
      "swimming",
      "play",
    ],
  },
  {
    name: "Home, Food & Clothing",
    clues: [
      "food",
      "drink",
      "meal",
      "cooking",
      "kitchen",
      "furniture",
      "home",
      "fashion",
      "clothing",
      "apparel",
      "shop",
      "shopping",
      "household",
      "garment",
      "restaurant",
      "garden",
      "entertainment",
      "laundry",
    ],
  },
  {
    name: "People, Health & Safety",
    clues: [
      "health",
      "emergency",
      "medical",
      "safety",
      "hazard",
      "danger",
      "warning",
      "people",
      "person",
      "human",
      "accessibility",
      "emotion",
      "community",
      "social",
      "user",
      "wellbeing",
      "wellness",
      "medicine",
    ],
  },
  {
    name: "Objects & Equipment",
    clues: [
      "tool",
      "equipment",
      "hardware",
      "device",
      "sensor",
      "photography",
      "camera",
      "music",
      "art",
      "instrument",
      "science",
      "office",
      "work",
      "technology",
    ],
  },
  {
    name: "Data & Measurements",
    clues: [
      "time",
      "measure",
      "measurement",
      "number",
      "chart",
      "diagram",
      "graph",
      "data",
      "statistics",
      "analytics",
      "unit",
      "calendar",
      "date",
      "ruler",
      "clock",
      "quantity",
      "percentage",
    ],
  },
] as const;
function objectEntries(input: unknown): [string, unknown][] {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Malformed installed icon data.");
  return Object.entries(input);
}
const tags = new Map(objectEntries(keywordMap));
const fragments = new Map<string, string[]>();
export type ExpandedReportIcon = { id: string; label: string; category: string; tags: string[] };
function signature(name: string, field: string, value: unknown) {
  if (!groupFields[name]?.includes(field) || typeof value !== "string" || value.length > 6000)
    throw new Error("Unexpected installed icon geometry attribute.");
  const valid =
    field === "d"
      ? /^[MZLHVCSQTAEmzlhvcsqtae0-9.+,\s-]+$/.test(value)
      : field === "fill"
        ? value === "currentColor"
        : /^[0-9.,+\s-]+$/.test(value);
  if (!valid) throw new Error("Unsafe installed icon geometry attribute.");
  return `${field}="${value}"`;
}
function shape(input: unknown) {
  if (!Array.isArray(input) || input.length !== 2) throw new Error("Malformed installed icon geometry.");
  const [element, attrs]: unknown[] = input;
  if (typeof element !== "string" || !Object.hasOwn(groupFields, element)) throw new Error("Unexpected installed icon geometry element.");
  return `<${element} ${objectEntries(attrs)
    .map(([key, value]) => signature(element, key, value))
    .join(" ")}/>`;
}
function related(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const clean = value.filter(
    (tag: unknown): tag is string => typeof tag === "string" && tag.length > 0 && tag.length <= 64 && !/[\x00-\x1f\x7f]/.test(tag),
  );
  return [...new Set(clean)];
}
function categoryFor(name: string, keywords: string[]) {
  const parts = name.split("-");
  let best: string = "Interface & Symbols";
  let top = 0;
  for (const category of categories) {
    const score = category.clues.reduce((sum, clue) => sum + (parts.includes(clue) ? 4 : 0) + (keywords.includes(clue) ? 1 : 0), 0);
    if (score > top) {
      top = score;
      best = category.name;
    }
  }
  return best;
}
export const expandedReportIcons = objectEntries(geometry).map(([name, nodes]): ExpandedReportIcon => {
  if (!namePattern.test(name) || !Array.isArray(nodes) || !nodes.length || nodes.length > 150)
    throw new Error("Malformed installed icon name or geometry.");
  const id = "lucide-" + name;
  const bucket = name.charAt(0);
  const symbols = fragments.get(bucket) ?? [];
  symbols.push(`<symbol id="${id}" viewBox="0 0 24 24">${nodes.map(shape).join("")}</symbol>`);
  fragments.set(bucket, symbols);
  const keywords = related(tags.get(name));
  const label = name
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return { id, label, category: categoryFor(name, keywords), tags: keywords.slice(0, 8) };
});
const license = read("LICENSE").replace(/^-{2,}$/gm, "");
if (license.includes("--")) throw new Error("Installed icon notices cannot be embedded safely.");
export const expandedReportIconBuckets = [...fragments.keys()].sort();
const sprites = new Map<string, string>();
/** The exact path bucket controls only a map lookup. No requests or caller-supplied markup. */
export function expandedReportIconSprite(bucket: string): string | undefined {
  const symbols = fragments.get(bucket);
  if (!symbols) return undefined;
  const cached = sprites.get(bucket);
  if (cached) return cached;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><!--\n${license}\n--><defs>${symbols.join("")}</defs></svg>`;
  sprites.set(bucket, svg);
  return svg;
}
