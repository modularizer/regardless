/** Household-profile-owned home preferences. Bookmarks are navigation to explicitly safe in-app pages only. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";

import {
  defaultHomeLayout, HomeLayoutError, homeLayoutRevisionConflict, parseHomeLayout, parseHomeLayoutWrite,
  readHomeLayoutFields, type HomeLayout,
} from "./home-layout-domain.js";
export * from "./home-layout-domain.js";

type Row = { layout: unknown; revision: number; updated_at: Date };
function unpack(row: Row): HomeLayout {
  return parseHomeLayout({ ...readHomeLayoutFields(row.layout, ["version", "widgets", "shortcuts", "bookmarks"], ["images"]), revision: row.revision });
}
export async function readHomeLayout(db: Database | null): Promise<HomeLayout> {
  if (!db) return defaultHomeLayout();
  const { rows } = await db.pool.query<{
    revision: number;
    version: number;
    widgets: unknown;
    shortcuts: unknown;
    bookmarks: unknown;
    images: unknown;
  }>(
    `SELECT prefs.revision,prefs.version,prefs.widgets,prefs.shortcuts,
      saved.layout->'bookmarks' AS bookmarks,saved.layout->'images' AS images
    FROM home_layout_preferences AS prefs
    LEFT JOIN personal_home_layouts AS saved ON saved.owner_id=prefs.owner_id AND saved.owner_id=$1
    WHERE prefs.owner_id=$1`,
    [personalOwner()],
  );
  const entry = rows[0];
  if (!entry || entry.revision === 0) return defaultHomeLayout();
  const { revision, version, widgets, shortcuts, bookmarks, images } = entry;
  return parseHomeLayout({ revision, version, widgets, shortcuts, bookmarks: bookmarks ?? [], ...(images === null ? {} : { images }) });
}
export async function saveHomeLayout(db: Database, input: unknown): Promise<HomeLayout> {
  const checked = parseHomeLayoutWrite(input),
    owner = personalOwner();
  const { revision, ...layout } = checked;
  const payload = JSON.stringify(layout);
  return db.transaction(async (client) => {
    const images = [...new Set(Object.values(checked.images ?? {}))];
    if (images.length) {
      const matches = await client.query<{ id: string }>(
        "SELECT id::text FROM personal_home_assets WHERE owner_id=$1 AND id=ANY($2::uuid[]) FOR KEY SHARE",
        [owner, images],
      );
      if (matches.rows.length !== images.length) throw new HomeLayoutError("One or more artwork items are not available to this profile.");
    }
    const result =
      revision === 0
        ? await client.query<Row>(
            `INSERT INTO personal_home_layouts(owner_id,revision,layout) VALUES($1,1,$2::jsonb)
        ON CONFLICT(owner_id) DO NOTHING RETURNING layout,revision,updated_at`,
            [owner, payload],
          )
        : await client.query<Row>(
            `UPDATE personal_home_layouts SET layout=$2::jsonb,revision=revision+1,updated_at=clock_timestamp()
        WHERE owner_id=$1 AND revision=$3 RETURNING layout,revision,updated_at`,
            [owner, payload, revision],
          );
    const row = result.rows[0];
    if (!row) throw homeLayoutRevisionConflict();
    const saved = unpack(row),
      id = randomUUID(),
      at = row.updated_at.toISOString();
    await appendEvent(client, {
      id,
      type: "home-layout.changed",
      version: 1,
      aggregateId: "home-layout:" + owner,
      aggregateSequence: saved.revision,
      scope: { ownerId: owner },
      correlationId: id,
      occurredAt: at,
      recordedAt: at,
      payload: { revision: saved.revision },
    });
    return saved;
  });
}
