import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import {
  homeAssetMaxBytes,
  homeAssetQuota,
  normalizeHomeAsset,
  readHomeAsset,
  sanitizeHomeGif,
  sanitizeHomeSvg,
  saveHomeAsset,
} from "./home-assets.js";
import { defaultHomeLayout, parseHomeLayout, readHomeLayout, saveHomeLayout } from "./home-layout.js";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round"><g><path d="M 1,1 L 5,5 Z"/><circle cx="10" cy="10" r="2" /></g></svg>';
const svgAsset = { mime: "image/svg+xml", base64: Buffer.from(svg).toString("base64") };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAEElEQVR4nGP8zwAFTAyYLAAdWwEFNX6VDAAAAABJRU5ErkJggg==";
const gif =
  "R0lGODlhAwADAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh/g5kbyBub3QgcHVibGlzaAAh+QQABQAAACwAAAAAAwADAAAIBwABCBw4MCAAIfkEAQUAAQAsAAAAAAMAAwCBAAD/AAAAAAAAAAAACAcAAQgcODAgADs=";
describe("safe home artwork", () => {
  it("parses and reconstructs valid geometric SVG only", () => {
    const actual = normalizeHomeAsset(svgAsset);
    expect(actual.mime).toBe("image/svg+xml");
    expect(actual.bytes.toString()).toContain('d="M 1 1 L 5 5 Z"');
    expect(actual.bytes.toString()).toContain('width="24" height="24"');
    expect(sanitizeHomeSvg(actual.bytes)).toEqual(actual.bytes);
    const bad = [
      '<?xml version="1.0"?>' + svg,
      '<!DOCTYPE svg [ <!ENTITY data "malicious"> ]>' + svg,
      '<svg width="10" height="10"><script>alert(1)</script></svg>',
      '<svg width="10" height="10"><foreignObject><div /></foreignObject></svg>',
      '<svg width="10" height="10"><circle r="1" onclick="run()"/></svg>',
      '<svg width="10" height="10"><circle r="1" style="stroke:red"/></svg>',
      '<svg width="10" height="10"><circle r="1" fill="url(https://example.com/a)"/></svg>',
      '<svg width="10" height="10"><image href="https://example.com/a"/></svg>',
      '<svg width="10" height="10"><a href="javascript:whatever"><circle r="1"/></a></svg>',
      '<svg width="10" height="10"><circle r="1"><animate attributeName="r"/></circle></svg>',
      '<svg width="10" height="10"><g>&#99;</g><circle r="1"/></svg>',
      '<svg width="10" height="10"><path d="M0 0 L1"/></svg>',
      '<svg width="10" height="10"><path d="M0 0 A 1 1 0 5 2 1 1"/></svg>',
      '<svg width="1800" height="1000"><circle r="1"/></svg>',
      '<svg width="10" height="10"><circle r="1" r="2"/></svg>',
      svg + '<svg width="10" height="10"><circle r="1"/></svg>',
      svg.replace("<g>", "<g>".repeat(12)).replace("</g>", "</g>".repeat(12)),
    ];
    for (const input of bad) expect(() => sanitizeHomeSvg(Buffer.from(input)), input).toThrow();
  });
  it("strips raster metadata, bounds image pixels and rejects invalid PNG payloads", () => {
    const bare = Buffer.from(png, "base64");
    const text = Buffer.alloc(12 + 5);
    text.writeUInt32BE(5);
    text.write("tEXt", 4, "ascii");
    text.write("hello", 8, "ascii");
    const decorated = Buffer.concat([bare.subarray(0, 33), text, bare.subarray(33)]);
    expect(normalizeHomeAsset({ mime: "image/png", base64: decorated.toString("base64") }).bytes).toEqual(bare);
    const huge = Buffer.from(bare);
    huge.writeUInt32BE(1025, 16);
    const broken = Buffer.from(bare);
    broken[42] = 0;
    for (const bytes of [huge, broken]) expect(() => normalizeHomeAsset({ mime: "image/png", base64: bytes.toString("base64") })).toThrow();
  });
  it("reconstructs JPEG without application or comment metadata and rejects unsupported dimension changes", () => {
    const encoded =
      "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAADAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AMX//2Q==";
    const jpeg = Buffer.from(encoded, "base64");
    const note = Buffer.concat([Buffer.from([255, 254, 0, 6]), Buffer.from("hide")]);
    const decorated = Buffer.concat([jpeg.subarray(0, 2), note, jpeg.subarray(2)]);
    const original = normalizeHomeAsset({ mime: "image/jpeg", base64: encoded }).bytes;
    expect(original.includes(Buffer.from("JFIF"))).toBe(false);
    expect(normalizeHomeAsset({ mime: "image/jpeg", base64: decorated.toString("base64") }).bytes).toEqual(original);
    const changed = Buffer.concat([jpeg.subarray(0, -2), Buffer.from([255, 220, 0, 4, 16, 0]), jpeg.subarray(-2)]);
    expect(() => normalizeHomeAsset({ mime: "image/jpeg", base64: changed.toString("base64") })).toThrow();
  });
  it("keeps safe GIF frames and looping while stripping comments, malformed and oversized images", () => {
    const original = Buffer.from(gif, "base64");
    const { bytes, mime } = normalizeHomeAsset({ mime: "image/gif", base64: gif });
    expect(mime).toBe("image/gif");
    expect(bytes.includes(Buffer.from("NETSCAPE2.0"))).toBe(true);
    expect(bytes.includes(Buffer.from("do not publish"))).toBe(false);
    expect(sanitizeHomeGif(bytes)).toEqual(bytes);
    expect(() => sanitizeHomeGif(original.subarray(0, -1))).toThrow();
    const huge = Buffer.from(original);
    huge.writeUInt16LE(1025, 6);
    expect(() => sanitizeHomeGif(huge)).toThrow();
    const corrupt = Buffer.from(original);
    const data = corrupt.indexOf(Buffer.from([8, 7, 0, 1, 8, 28, 56, 48, 32]));
    expect(data).toBeGreaterThan(0);
    corrupt[data + 5] = 255;
    expect(() => sanitizeHomeGif(corrupt)).toThrow();
  });
  it("requires canonical base64 and rejects asset URLs, paths and unknown layout slots", () => {
    for (const input of [
      { ...svgAsset, url: "https://example.com/icon.svg" },
      { mime: "image/svg+xml", base64: "data:image/svg+xml;base64," + svgAsset.base64 },
      { ...svgAsset, base64: svgAsset.base64 + "\n" },
      { ...svgAsset, base64: Buffer.alloc(homeAssetMaxBytes + 1).toString("base64") },
      { mime: "image/jpeg", base64: png },
      { ...svgAsset, mime: "text/html" },
    ])
      expect(() => normalizeHomeAsset(input)).toThrow();
    for (const images of [{ unknown: randomUUID() }, { outfit: "https://example.com/test" }, { outfit: "./photo.png" }, { outfit: "" }, []])
      expect(() => parseHomeLayout({ ...defaultHomeLayout(), images })).toThrow();
  });
});

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("stored home artwork", () => {
  it("deduplicates by profile, prevents cross-profile reads and attachment, and enforces quota", async () => {
    const db = new Database(dbUrl ?? "");
    try {
      const [a, b] = await Promise.all(
        ["a", "b"].map((n) => saveHouseholdProfile(db, { name: "home-assets-" + n + "-" + randomUUID(), relationship: "other" })),
      );
      const asset = await withPersonalOwner(a!.id, () => saveHomeAsset(db, svgAsset));
      expect(await withPersonalOwner(a!.id, () => saveHomeAsset(db, svgAsset))).toEqual(asset);
      expect(await withPersonalOwner(a!.id, () => readHomeAsset(db, asset.id))).toEqual(normalizeHomeAsset(svgAsset));
      await expect(withPersonalOwner(b!.id, () => readHomeAsset(db, asset.id))).resolves.toBeNull();
      const draft = { ...defaultHomeLayout(), images: { outfit: asset.id, "forecast-week": asset.id } };
      await expect(withPersonalOwner(b!.id, () => saveHomeLayout(db, draft))).rejects.toMatchObject({ status: 400 });
      expect(await withPersonalOwner(b!.id, () => readHomeLayout(db))).toEqual(defaultHomeLayout());
      expect(await withPersonalOwner(a!.id, () => saveHomeLayout(db, draft))).toEqual({ ...draft, revision: 1 });
      expect(await withPersonalOwner(b!.id, () => saveHomeAsset(db, svgAsset))).not.toEqual(asset);
      const fill = await withPersonalOwner(a!.id, () =>
        Promise.all(
          Array.from({ length: homeAssetQuota - 1 }, (_, i) => {
            const art = '<svg width="64" height="64"><circle cx="' + i + '" cy="20" r="8"/></svg>';
            return saveHomeAsset(db, { mime: "image/svg+xml", base64: Buffer.from(art).toString("base64") });
          }),
        ),
      );
      expect(new Set(fill.map((item) => item.id)).size).toBe(homeAssetQuota - 1);
      await expect(withPersonalOwner(a!.id, () => saveHomeAsset(db, { mime: "image/gif", base64: gif }))).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      await db.close();
    }
  });
});
