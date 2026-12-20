/** Portable home layout replication. Revision counters belong to each replica, not to the wire. */
import { parseHomeLayout, HomeLayoutError, type HomeLayout } from "../answer-tools/home-layout-domain.js";
import { validateBrowserHomeLayout } from "../answer-tools/browser-home-capabilities.js";
import { contentSha256 } from "../storage/content-sha.js";

export const homeLayoutSyncRoute = "/api/sync/v1/home-layout";
export const homeLayoutWireLimit = 32_768;
export const syncDigestPattern = /^[0-9a-f]{64}$/;
export type HomeLayoutCopy = Omit<HomeLayout, "revision" | "images">;
export type HomeLayoutSyncResult = "inserted" | "updated" | "exists" | "retained" | "conflict" | "empty" | "unsupported";

export function layoutCopy(layout: HomeLayout): HomeLayoutCopy {
  validateBrowserHomeLayout(layout);
  const { version, widgets, shortcuts, bookmarks } = layout;
  return { version, widgets, shortcuts, bookmarks };
}
export function validateLayoutCopy(raw: unknown): HomeLayoutCopy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(key => !["version", "widgets", "shortcuts", "bookmarks"].includes(key)))
    throw new HomeLayoutError("Invalid portable layout.");
  return layoutCopy(parseHomeLayout({ ...raw, revision: 0 }));
}
export function layoutSnapshot(layout: HomeLayout) {
  if (!layout.revision) return { support: "portable", copy: null } as const;
  try { return { support: "portable", copy: layoutCopy(layout) } as const; }
  catch (error) {
    if (error instanceof HomeLayoutError) return { support: "unsupported", copy: null } as const;
    throw error;
  }
}
export async function layoutHash(copy: HomeLayoutCopy) {
  return contentSha256(JSON.stringify(validateLayoutCopy(copy)));
}
export async function compareLayout(base: string | null, incoming: HomeLayoutCopy, current: HomeLayoutCopy | null): Promise<HomeLayoutSyncResult> {
  const [next, present] = await Promise.all([layoutHash(incoming), current ? layoutHash(current) : null]);
  if (next === present) return "exists";
  if (present === null) return "inserted";
  if (base === null) return "conflict";
  if (next === base) return "retained";
  return present === base ? "updated" : "conflict";
}
export function decodeLayoutTransfer(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => key !== "copy" && key !== "base"))
    throw new HomeLayoutError("Invalid layout transfer.");
  const { copy, base } = input as Record<string, unknown>;
  if (base !== null && (typeof base !== "string" || !syncDigestPattern.test(base))) throw new HomeLayoutError("Invalid layout ancestor.");
  return { copy: validateLayoutCopy(copy), base };
}
