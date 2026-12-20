import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { builtInReportArt as reportArtCatalog } from "./report-art.js";
import { describe, it, expect } from "vitest";
import { Database } from "../storage/database.js";
import { parseCustomReportSpec, parseCustomReportValues, saveCustomReport, listCustomReports } from "./custom-reports.js";
const spec = {
  title: "Trail visit",
  theme: "forest",
  fields: [
    { id: "surface", label: "Surface", kind: "choice", options: ["Wet", "Dry"], required: true },
    { id: "slick", label: "Slipperiness", kind: "scale", min: 0, max: 4 },
    { id: "depth", label: "Snow depth", kind: "number", unit: "cm", min: 0 },
    { id: "notes", label: "What happened?", kind: "text" },
  ],
};
const values = { surface: "Wet", slick: 0, depth: 0, notes: "Conditions:\nLight snow" };
describe("custom report forms", () => {
  it("accepts typed data and refuses undeclared fields, unlisted choices, and invalid bounds", () => {
    const normalized = parseCustomReportSpec(spec);
    expect(parseCustomReportValues(normalized, values)).toEqual(values);
    expect(() => parseCustomReportValues(normalized, { surface: "Muddy" })).toThrow("offered value");
    expect(() => parseCustomReportValues(normalized, { ...values, slick: 1.5 })).toThrow("outside");
    expect(() => parseCustomReportValues(normalized, { ...values, depth: -1 })).toThrow("outside");
    expect(() => parseCustomReportValues(normalized, { slick: 0 })).toThrow("required");
    expect(() => parseCustomReportSpec({ ...spec, script: "alert(1)" })).toThrow("Unknown");
    expect(() => parseCustomReportSpec({ ...spec, fields: [{ id: "constructor", kind: "text", label: "Bad" }] })).toThrow("identifier");
  });
  it("validates bundled art at each level without changing the values", () => {
    const art = { icon: "snow", illustration: "alpine" };
    const input = { ...spec, art, fields: [{ ...spec.fields[0], art: { icon: "wind" }, optionArt: [null, art] }, ...spec.fields.slice(1)] };
    const normalized = parseCustomReportSpec(input);
    expect(normalized).toEqual(input);
    expect(parseCustomReportValues(normalized, values)).toEqual(values);
    for (const icon of ["https://example.invalid/track", "../cloud", "constructor", "unlisted"]) {
      expect(() => parseCustomReportSpec({ ...spec, art: { icon } })).toThrow("catalog");
    }
    expect(() => parseCustomReportSpec({ ...spec, art: { html: "<img>" } })).toThrow("Unknown");
    expect(() => parseCustomReportSpec({ ...spec, fields: [{ ...spec.fields[0], optionArt: [null] }] })).toThrow("Match optionArt");
    expect(() => parseCustomReportSpec({ ...spec, fields: [{ ...spec.fields[1], optionArt: [] }] })).toThrow("Unknown");
  });
  it("ships every catalog asset as inert, unique, local SVG", () => {
    const dir = new URL("../../public/report-art/", import.meta.url);
    const sprite = readFileSync(new URL("icons.svg", dir), "utf8");
    expect([...sprite.matchAll(/<symbol id="([a-z-]+)"/g)].map((match) => match[1])).toEqual(reportArtCatalog.icons.map(({ id }) => id));
    const ids = reportArtCatalog.illustrations.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      const image = readFileSync(new URL(id + ".svg", dir), "utf8");
      expect(image).toMatch(/^<svg/);
      expect(image).not.toMatch(/<script|<foreignObject|\son\w+\s*=|\shref=/i);
    }
  });
});
describe.skipIf(!process.env.RASTER_TEST_DATABASE_URL)("custom report PostgreSQL", () => {
  it("stores one private report and emits one redacted event for retries", async () => {
    const db = new Database(process.env.RASTER_TEST_DATABASE_URL ?? "");
    const input = { id: randomUUID(), spec: { ...spec, art: { icon: "trees", illustration: "forest" } }, values };
    try {
      const [first, retry] = await Promise.all([saveCustomReport(db, input), saveCustomReport(db, input)]);
      expect(first).toEqual(retry);
      expect(first.values).toEqual(values);
      expect(first.spec.art).toEqual(input.spec.art);
      expect((await listCustomReports(db)).find((row) => row.id === input.id)).toEqual(first);
      await expect(saveCustomReport(db, { ...input, values: { ...values, surface: "Dry" } })).rejects.toMatchObject({ status: 409 });
      const { rows } = await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [input.id]);
      expect(rows).toEqual([{ payload: { reportId: input.id } }]);
    } finally {
      await db.close();
    }
  });
});
