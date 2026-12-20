import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { personalWeatherDay, savePersonalWeather } from "./log.js";
import { listWardrobe, removeWardrobeItem, saveWardrobeItem, wardrobeRefs } from "./wardrobe.js";
import { readWardrobePhoto, removeWardrobePhoto, saveWardrobePhoto, stripWardrobePhotoMetadata } from "./wardrobe-photo.js";
import { checkGarmentRecipe, garmentTemplates } from "./garment-tools.js";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64");
it("validates every starter as a renderable recipe and never runs supplied code", () => {
  for (const template of garmentTemplates) expect(checkGarmentRecipe(template.starter).renderable).toBe(true);
  expect(checkGarmentRecipe({ garment: "custom", color: "#7F3AAA" })).toMatchObject({ renderable: false, recipe: { color: "#7f3aaa" } });
  expect(() => checkGarmentRecipe({ garment: "shell", cut: "long-sleeve" })).toThrow("shirt");
  expect(() => checkGarmentRecipe({ garment: "base", script: "if(1){}" })).toThrow("unsupported");
});
it("bounds photos and removes an ancillary PNG text chunk before model use", () => {
  const chunk = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from("tEXtname\0abc"), Buffer.alloc(4)]);
  const decorated = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  expect(stripWardrobePhotoMetadata(decorated, "image/png")).toEqual(png);
  expect(() => stripWardrobePhotoMetadata(Buffer.from("not an image"), "image/png")).toThrow("valid JPEG");
});
const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("private wardrobe with PostgreSQL", () => {
  it("persists custom items, previews and photos; snapshots survive edits and removal", async () => {
    const db = new Database(url ?? "");
    const id = randomUUID(),
      custom = randomUUID();
    const date = new Date(Date.now() - 1000 * 60 * 120).toISOString().slice(0, 16);
    const point = { latitude: 42.7812, longitude: -121.0027, timezone: "UTC" };
    const shirt = {
      id,
      label: "Purple Trail Shirt",
      garment: "base",
      material: "Merino blend",
      warmth: "midweight",
      color: "#743F99",
      accentColor: "#f4cc53",
      pattern: "stripe",
      cut: "long-sleeve",
    };
    const entry = {
      id: randomUUID(),
      kind: "observation",
      ...point,
      localTime: date,
      notes: "",
      measurements: {},
      wardrobe: [
        { id, state: "wear" },
        { id: custom, state: "added" },
      ],
    };
    try {
      expect(await saveWardrobeItem(db, shirt)).toMatchObject({ label: shirt.label, color: "#743f99", pattern: "stripe", hasPhoto: false });
      expect(await saveWardrobeItem(db, { id: custom, label: "Sun scarf", material: "linen" })).toMatchObject({ garment: "custom" });
      expect(await saveWardrobePhoto(db, id, png, "image/png")).toEqual({ hasPhoto: true });
      expect((await listWardrobe(db)).find((item) => item.id === id)?.hasPhoto).toBe(true);
      expect((await readWardrobePhoto(db, id))?.bytes).toEqual(png);
      const original = await savePersonalWeather(db, entry);
      expect(original.wardrobe).toMatchObject([
        { id, label: shirt.label, pattern: "stripe", state: "wear" },
        { id: custom, label: "Sun scarf", state: "added" },
      ]);
      expect(() =>
        wardrobeRefs([
          { id, state: "removed" },
          { id, state: "wear" },
        ]),
      ).toThrow("one action");
      await saveWardrobeItem(db, { ...shirt, label: "New shirt name", color: "#123456" });
      await removeWardrobePhoto(db, id);
      expect(await readWardrobePhoto(db, id)).toBeNull();
      await removeWardrobeItem(db, { id: custom });
      expect(await savePersonalWeather(db, entry)).toEqual(original);
      await expect(savePersonalWeather(db, { ...entry, id: randomUUID() })).rejects.toThrow("no longer");
      expect((await personalWeatherDay(db, { ...point, date: date.slice(0, 10) })).entries[0]).toEqual(original);
    } finally {
      await db.close();
    }
  });
});
