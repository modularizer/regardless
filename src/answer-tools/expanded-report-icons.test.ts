import { describe, expect, it } from "vitest";
import { expandedReportIcons, expandedReportIconBuckets, expandedReportIconSprite } from "./expanded-report-icons.js";

describe("bundled report icon packs", () => {
  it("offers thousands of canonical, stable, searchable IDs including useful field-report concepts", () => {
    const byId = new Map(expandedReportIcons.map((icon) => [icon.id, icon]));
    expect(expandedReportIcons.length).toBeGreaterThan(2000);
    expect(byId.size).toBe(expandedReportIcons.length);
    expect(byId.get("lucide-cloud-sun")).toMatchObject({ label: "Cloud Sun", category: "Weather & Outdoors" });
    expect(byId.get("lucide-motorbike")?.tags).toContain("motorcycle");
    expect(expandedReportIcons.every(({ id }) => /^lucide-[a-z][a-z0-9-]{0,39}$/.test(id))).toBe(true);
    expect(new Set(expandedReportIcons.map(({ category }) => category)).size).toBeGreaterThanOrEqual(8);
  });
  it("serves canonical geometry in small same-origin buckets with Lucide and Feather notices", () => {
    let count = 0;
    for (const bucket of expandedReportIconBuckets) {
      const svg = expandedReportIconSprite(bucket) ?? "";
      expect(svg).toContain("Lucide Icons and Contributors");
      expect(svg).toContain("Cole Bemis");
      expect(svg.length).toBeLessThan(125_000);
      expect(svg).not.toMatch(/<script|<foreignObject|\son\w+\s*=|\shref=/i);
      count += [...svg.matchAll(/<symbol id="lucide-/g)].length;
    }
    expect(count).toBe(expandedReportIcons.length);
    expect(expandedReportIconSprite("../s")).toBeUndefined();
    expect(expandedReportIconSprite("z.svg")).toBeUndefined();
  });
});
