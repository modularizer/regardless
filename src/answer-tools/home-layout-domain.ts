/** Pure home-layout rules shared by PostgreSQL and IndexedDB. */
import { isHomeAssetId } from "./home-asset-id.js";

export const homeWidgetIds = ["current-weather", "forecast-week", "forecast-confidence", "forecast-notices"] as const;
export const homeShortcutIds = ["outfit", "weather-reports", "saved-reports", "forecast-compare", "journal", "sources"] as const;
export const homeBookmarkPaths = [
  "/",
  "/ask.html",
  "/watch.html",
  "/wardrobe.html",
  "/sports.html",
  "/marine.html",
  "/sensors.html",
  "/source-studio.html",
  "/component-library.html",
] as const;
export type HomeWidgetId = (typeof homeWidgetIds)[number];
export type HomeShortcutId = (typeof homeShortcutIds)[number];
export type HomeBookmarkPath = (typeof homeBookmarkPaths)[number] | `/ask.html?q=${string}`;
export type HomeBookmark = { id: string; label: string; path: HomeBookmarkPath };
export type HomeLayout = {
  version: 1;
  revision: number;
  widgets: HomeWidgetId[];
  shortcuts: HomeShortcutId[];
  bookmarks: HomeBookmark[];
  images?: Partial<Record<HomeWidgetId | HomeShortcutId, string>>;
};
export class HomeLayoutError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const maxBookmarks = 24;
const maxRevision = 2_000_000_000;
const bookmarkId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const unseenControls = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;
export function defaultHomeLayout(): HomeLayout {
  return {
    version: 1,
    revision: 0,
    widgets: [],
    shortcuts: [],
    bookmarks: [],
  };
}
export function readHomeLayoutFields(input: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    throw new HomeLayoutError("Send a valid home layout.");
  const entries = Reflect.ownKeys(input);
  if (entries.length < keys.length || entries.length > keys.length + optional.length || !keys.every((key) => Object.hasOwn(input, key)))
    throw new HomeLayoutError("Home layout fields are missing or unrecognized.");
  const fields: Record<string, unknown> = {};
  for (const key of entries) {
    if (typeof key !== "string" || (!keys.includes(key) && !optional.includes(key)))
      throw new HomeLayoutError("Home layout fields are missing or unrecognized.");
    const own = Object.getOwnPropertyDescriptor(input, key);
    if (!own || !("value" in own)) throw new HomeLayoutError("Home layout fields must be data.");
    fields[key] = own.value;
  }
  return fields;
}
function allowed<T extends string>(input: unknown, options: readonly T[]): input is T {
  return typeof input === "string" && options.some((option) => option === input);
}
function list(input: unknown, max: number): unknown[] {
  if (!Array.isArray(input) || input.length > max) throw new HomeLayoutError("Too many or invalid home items.");
  return Array.from({ length: input.length }, (_, i) => {
    const own = Object.getOwnPropertyDescriptor(input, String(i));
    if (!own || !("value" in own)) throw new HomeLayoutError("Home items must be data.");
    return own.value as unknown;
  });
}
function ids<T extends string>(input: unknown, options: readonly T[]): T[] {
  const values = list(input, options.length);
  const result: T[] = [];
  for (const entry of values) {
    if (!allowed(entry, options) || result.includes(entry)) throw new HomeLayoutError("Choose distinct, supported home items.");
    result.push(entry);
  }
  return result;
}
export function parseHomeBookmarkPath(input: unknown): HomeBookmarkPath {
  if (allowed(input, homeBookmarkPaths)) return input;
  // Exact pathname only; the single q parameter is rendered into the Ask text input, not executed.
  if (
    typeof input !== "string" ||
    input.length > 2900 ||
    unseenControls.test(input) ||
    !/^\/ask\.html\?q=[a-zA-Z0-9~!*'()._+%-]+$/.test(input)
  )
    throw new HomeLayoutError("Bookmark a supported Regardless page or an Ask draft.");
  let draft: string;
  try {
    draft = decodeURIComponent(input.slice("/ask.html?q=".length).replace(/\+/g, " "));
  } catch {
    throw new HomeLayoutError("The Ask draft link has invalid encoding.");
  }
  if (!draft.trim() || draft.length > 240 || unseenControls.test(draft))
    throw new HomeLayoutError("An Ask draft must have 1–240 plain-text characters.");
  return `/ask.html?q=${encodeURIComponent(draft.trim())}`;
}
export function parseHomeLayout(input: unknown): HomeLayout {
  const fields = readHomeLayoutFields(input, ["version", "revision", "widgets", "shortcuts", "bookmarks"], ["images"]);
  if (
    fields.version !== 1 ||
    typeof fields.revision !== "number" ||
    !Number.isInteger(fields.revision) ||
    fields.revision < 0 ||
    fields.revision > maxRevision
  )
    throw new HomeLayoutError("A valid home layout version and revision are required.");
  const widgets = ids(fields.widgets, homeWidgetIds),
    shortcuts = ids(fields.shortcuts, homeShortcutIds);
  const seen = new Set<string>();
  const bookmarks = list(fields.bookmarks, maxBookmarks).map((candidate) => {
    const { id, label, path } = readHomeLayoutFields(candidate, ["id", "label", "path"]);
    if (typeof id !== "string" || !bookmarkId.test(id) || seen.has(id)) throw new HomeLayoutError("Bookmarks need distinct IDs.");
    const safePath = parseHomeBookmarkPath(path);
    if (typeof label !== "string" || !label.trim() || label.length > 80 || unseenControls.test(label))
      throw new HomeLayoutError("A bookmark needs a short, plain-text name.");
    seen.add(id);
    return { id, label: label.trim(), path: safePath };
  });
  const images: NonNullable<HomeLayout["images"]> = {};
  if (Object.hasOwn(fields, "images")) {
    const choices = [...homeWidgetIds, ...homeShortcutIds];
    for (const [slot, id] of Object.entries(readHomeLayoutFields(fields.images, [], choices))) {
      if (!allowed(slot, choices) || !isHomeAssetId(id))
        throw new HomeLayoutError("Choose valid home artwork for a supported widget or shortcut.");
      images[slot] = id;
    }
  }
  const data = { version: 1 as const, widgets, shortcuts, bookmarks, ...(Object.hasOwn(fields, "images") ? { images } : {}) };
  if (new TextEncoder().encode(JSON.stringify(data)).length > 24_000) throw new HomeLayoutError("The saved home layout is too large.");
  return { ...data, revision: fields.revision };
}

/** Validate an editable layout before performing a storage-level compare and swap. */
export function parseHomeLayoutWrite(input: unknown): HomeLayout {
  const checked = parseHomeLayout(input);
  if (checked.revision === maxRevision) throw new HomeLayoutError("This layout cannot accept more revisions.", 409);
  return checked;
}

export const homeLayoutRevisionConflict = () =>
  new HomeLayoutError("Your home changed in another tab. Refresh it before saving again.", 409);
