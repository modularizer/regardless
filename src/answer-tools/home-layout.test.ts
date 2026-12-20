import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { defaultHomeLayout, parseHomeBookmarkPath, parseHomeLayout, readHomeLayout, saveHomeLayout } from "./home-layout.js";

describe("home layout validation", () => {
  it("returns fresh defaults and allows empty selections, ordering and plain bookmark labels", async () => {
    const defaults = await readHomeLayout(null);
    defaults.widgets.push("forecast-week", "current-weather");
    expect(await readHomeLayout(null)).toMatchObject({ widgets: [], shortcuts: [] });
    expect(parseHomeLayout({ ...defaults, shortcuts: [], bookmarks: [{ id: "home", label: " Home ", path: "/" }] })).toMatchObject({
      widgets: ["forecast-week", "current-weather"],
      shortcuts: [],
      bookmarks: [{ id: "home", label: "Home", path: "/" }],
    });
  });
  it("accepts only a safely encoded Ask text draft and exact static pages", () => {
    expect(parseHomeBookmarkPath("/ask?q=What+about+snow%3F")).toBe("/ask?q=What%20about%20snow%3F");
    expect(parseHomeBookmarkPath("/ask?q=weather%3Aclear")).toBe("/ask?q=weather%3Aclear");
    const bad = [
      "//host",
      "/\\host",
      "https://host",
      "javascript:alert(1)",
      "/other",
      "/ask?ask=run",
      "/ask?q=query&ask=run",
      "/ask?q=one&q=two",
      "/ask?q=query#hash",
      "/ask?Q=query",
      "/ask?q=%C3",
      "/ask?q=%00no",
      "/ask?q=%0Ano",
      "/ask?q=%20",
      "/ask?q=" + "x".repeat(241),
      "/ask?q=no\n",
      "/ask/%2e%2e",
      "/watch?next=https%3A%2F%2Fhost",
    ];
    for (const path of bad) expect(() => parseHomeBookmarkPath(path), path).toThrow();
  });
  it("rejects profile injection, unknown config entries, duplicate IDs, control text and bad revisions", () => {
    const base = defaultHomeLayout();
    const bookmark = { id: "spot", label: "Cool spot", path: "/wardrobe" };
    const bad = [
      { ownerId: "other" },
      { revision: "0" },
      { version: 2 },
      { revision: -1 },
      { widgets: ["made-up"] },
      { widgets: ["current-weather", "current-weather"] },
      { shortcuts: ["outfit", "unknown"] },
      { bookmarks: [bookmark, bookmark] },
      { bookmarks: [{ ...bookmark, label: "first\u202elast" }] },
      { bookmarks: Array.from({ length: 25 }, (_, i) => ({ ...bookmark, id: "b" + i })) },
    ];
    for (const patch of bad) expect(() => parseHomeLayout({ ...base, ...patch })).toThrow();
    const withGetter = {
      ...base,
      get widgets() {
        throw new Error("should not run");
      },
    };
    expect(() => parseHomeLayout(withGetter)).toThrow("fields must be data");
  });
});

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("stored profile home layouts", () => {
  it("isolates concurrent household reads, writes and notifications, and rejects stale writes", async () => {
    const db = new Database(dbUrl ?? "");
    try {
      const [first, second] = await Promise.all(
        ["first", "second"].map((word) => saveHouseholdProfile(db, { name: word + "-" + randomUUID(), relationship: "other" })),
      );
      const base = defaultHomeLayout();
      const draftA = {
        ...base,
        widgets: ["forecast-notices"],
        bookmarks: [{ id: "draft", label: "Question", path: "/ask?q=How%20cold%3F" }],
      };
      const draftB = { ...base, widgets: [], shortcuts: ["journal"] };
      expect(await withPersonalOwner(second!.id, () => readHomeLayout(db))).toEqual(base);
      const [savedA, savedB] = await Promise.all([
        withPersonalOwner(first!.id, () => saveHomeLayout(db, draftA)),
        withPersonalOwner(second!.id, () => saveHomeLayout(db, draftB)),
      ]);
      expect(savedA).toEqual({ ...draftA, revision: 1 });
      expect(savedB).toEqual({ ...draftB, revision: 1 });
      const latest = await withPersonalOwner(first!.id, () =>
        Promise.allSettled([saveHomeLayout(db, { ...savedA, bookmarks: [] }), saveHomeLayout(db, { ...savedA, widgets: [] })]),
      );
      expect(latest.filter((v) => v.status === "fulfilled")).toHaveLength(1);
      expect(latest.find((v) => v.status === "rejected")).toMatchObject({ reason: { status: 409 } });
      await expect(withPersonalOwner(second!.id, () => saveHomeLayout(db, draftB))).rejects.toMatchObject({ status: 409 });
      expect(await withPersonalOwner(second!.id, () => readHomeLayout(db))).toEqual(savedB);
      const { rows } = await db.pool.query(
        `SELECT owner_id,aggregate_sequence::int AS rev,payload
       FROM domain_events WHERE owner_id=ANY($1::text[]) AND event_type='home-layout.changed' ORDER BY owner_id,rev`,
        [[first!.id, second!.id]],
      );
      expect(rows).toHaveLength(3);
      expect(rows.filter((row) => row.owner_id === first!.id).map((row) => row.payload)).toEqual([{ revision: 1 }, { revision: 2 }]);
    } finally {
      await db.close();
    }
  });
});

it.skipIf(!dbUrl)("provides SQL defaults without projecting private bookmark text", async () => {
  const db = new Database(dbUrl!);
  try {
    const profile = await saveHouseholdProfile(db, { name: "sql-view-" + randomUUID(), relationship: "other" });
    const {
      rows: [initial],
    } = await db.pool.query("SELECT * FROM home_layout_preferences WHERE owner_id=$1", [profile.id]);
    expect(initial).toEqual({
      owner_id: profile.id,
      revision: 0,
      version: 1,
      widgets: defaultHomeLayout().widgets,
      shortcuts: defaultHomeLayout().shortcuts,
    });
    const saved = await withPersonalOwner(profile.id, () =>
      saveHomeLayout(db, {
        ...defaultHomeLayout(),
        widgets: [],
        shortcuts: [],
        bookmarks: [{ id: "secret-search", label: "Personal search", path: "/ask?q=Private%20draft" }],
      }),
    );
    const {
      rows: [updated],
    } = await db.pool.query("SELECT * FROM home_layout_preferences WHERE owner_id=$1", [profile.id]);
    expect(updated).toEqual({ owner_id: profile.id, revision: 1, version: 1, widgets: [], shortcuts: [] });
    expect(await withPersonalOwner(profile.id, () => readHomeLayout(db))).toEqual(saved);
  } finally {
    await db.close();
  }
});
