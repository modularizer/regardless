/** Authoritative, bundled visual vocabulary for custom reports. */
import { readFileSync } from "node:fs";
import { expandedReportIcons } from "./expanded-report-icons.js";
import { reportSceneLibrary } from "./report-scene-library.js";

interface ArtEntry {
  id: string;
  label: string;
  category?: string;
  tags?: readonly string[];
}
export interface ReportArt {
  icon?: string;
  illustration?: string;
}
export const builtInReportArt = JSON.parse(readFileSync(new URL("../../public/report-art/catalog.json", import.meta.url), "utf8")) as {
  version: number;
  icons: ArtEntry[];
  illustrations: ArtEntry[];
};
const sceneCategories: Record<string, string> = {
  alpine: "Mountains",
  forest: "Woodlands",
  coast: "Coast",
  storm: "Skies",
  aurora: "Skies",
  "golden-hour": "Skies",
  lake: "Waterways",
  city: "Settlements",
};
export const reportArtCatalog = {
  version: 2,
  icons: [...builtInReportArt.icons.map((item) => ({ ...item, category: "Field kit" })), ...expandedReportIcons],
  illustrations: [
    ...builtInReportArt.illustrations.map((item) => ({ ...item, category: sceneCategories[item.id] ?? "Skies" })),
    ...reportSceneLibrary,
  ],
};
export const reportIconIds = new Set(reportArtCatalog.icons.map(({ id }) => id));
export const reportIllustrationIds = new Set(reportArtCatalog.illustrations.map(({ id }) => id));
export const reportArtIndex = JSON.stringify(reportArtCatalog);

const matchTerms = (input: string) =>
  input
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** Return a compact page of agent-selectable IDs, ordered by strongest match. */
export function searchReportArt({
  q = "",
  kind,
  category,
  offset = 0,
}: {
  q?: string;
  kind?: "icon" | "illustration";
  category?: string;
  offset?: number;
}) {
  const terms = matchTerms(q);
  const results = [
    ...(kind === "illustration" ? [] : reportArtCatalog.icons.map((entry) => ({ kind: "icon", ...entry }))),
    ...(kind === "icon" ? [] : reportArtCatalog.illustrations.map((entry) => ({ kind: "illustration", ...entry }))),
  ].filter((entry) => {
    if (category && entry.category?.toLowerCase() !== category.toLowerCase()) return false;
    const words = [entry.id, entry.label, entry.category, ...("tags" in entry && entry.tags ? entry.tags : [])].join(" ").toLowerCase();
    return terms.every((term) => words.includes(term));
  });
  if (terms.length) {
    const score = (entry: ArtEntry) =>
      entry.id === q || entry.label.toLowerCase() === q.toLowerCase() ? 4 : entry.label.toLowerCase().includes(q.toLowerCase()) ? 2 : 0;
    results.sort((a, b) => score(b) - score(a));
  }
  const items = results.slice(offset, offset + 24);
  return { items, total: results.length, nextOffset: offset + items.length < results.length ? offset + items.length : null };
}
