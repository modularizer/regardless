import { expect, it } from "vitest";
import { parseCustomReportSpec } from "./custom-reports.js";
import { reportArtCatalog, reportIconIds, reportIllustrationIds, searchReportArt } from "./report-art.js";

it("indexes distinct searchable art and accepts expanded IDs in every report position", () => {
  expect(reportArtCatalog.icons.length).toBeGreaterThan(2200);
  expect(reportArtCatalog.illustrations.length).toBeGreaterThan(130);
  expect(reportIconIds.size).toBe(reportArtCatalog.icons.length);
  expect(reportIllustrationIds.size).toBe(reportArtCatalog.illustrations.length);
  const art = { icon: "lucide-cloud-sun", illustration: "sea-cliffs-rain" };
  const spec = {
    title: "Surf check",
    art,
    fields: [{ id: "go", label: "Conditions", kind: "choice", options: ["Good", "Fair"], art, optionArt: [art, null] }],
  };
  expect(parseCustomReportSpec(spec)).toEqual(spec);
});
it("returns exact labels first, supports search/categorization, and pages without repetition", () => {
  expect(searchReportArt({ kind: "icon", q: "lucide-cloud-sun" }).items[0]?.id).toBe("lucide-cloud-sun");
  const scenes = searchReportArt({ q: "rain", kind: "illustration", category: "coast" });
  expect(scenes.items.map((item) => item.id)).toEqual(["sea-cliffs-rain", "surf-break-rain"]);
  const first = searchReportArt({ kind: "icon" });
  const second = searchReportArt({ kind: "icon", offset: first.nextOffset ?? 0 });
  expect(first.items).toHaveLength(24);
  expect(first.nextOffset).toBe(24);
  expect(second.items.some((item) => first.items.some((other) => item.id === other.id))).toBe(false);
  expect(searchReportArt({ q: "gggarbage", kind: "illustration" })).toEqual({ items: [], total: 0, nextOffset: null });
});
