import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { configuredCollectionPlaces } from "./configured-places.js";

it("only reads an operator-selected plan, applies collector validation, and returns no file path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "regardless-location-plan-"));
  try {
    const f = join(dir, "watch.json");
    expect(await configuredCollectionPlaces("")).toEqual({ status: "off", places: [] });
    await writeFile(f, JSON.stringify({ places: [{ name: "Bend", latitude: 44.06, longitude: -121.32, secret: "not a field" }] }));
    expect(await configuredCollectionPlaces(f)).toEqual({
      status: "ready",
      places: [{ name: "Bend", latitude: 44.06, longitude: -121.32 }],
    });
    await writeFile(f, JSON.stringify({ places: [{ name: "Invalid", latitude: 110, longitude: -121 }] }));
    expect(await configuredCollectionPlaces(f)).toEqual({ status: "unavailable", places: [] });
    expect(await configuredCollectionPlaces(dir)).toEqual({ status: "unavailable", places: [] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
