/** Portable compare-and-set format for private wardrobe replication. */
import { parseWardrobeItem, type WardrobeItem } from "../personal-weather/wardrobe-domain.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { contentSha256 } from "../storage/content-sha.js";

export const wardrobeSyncRoute = "/api/wardrobe-sync";
export const wardrobeWireLimit = Math.ceil(webcamMaxBytes * 4 / 3) + 12_000;
export type WardrobePhoto = { mime: "image/png" | "image/jpeg"; base64: string };
export type WardrobeCopy = { version: 1; item: WardrobeItem; photo: WardrobePhoto | null };
export type WardrobeApply = "inserted" | "updated" | "exists" | "retained" | "conflict";
export const wardrobeBase = /^[0-9a-f]{64}$/;
const object = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
    throw new Error("Invalid private wardrobe transfer.");
  return value as Record<string, unknown>;
};
export function wardrobePhotoBytes(photo: WardrobePhoto) {
  const bytes = Uint8Array.from(atob(photo.base64), x => x.charCodeAt(0));
  const dim = inspectImageDimensions(bytes, photo.mime);
  return { bytes, ...dim };
}
export function decodeWardrobe(value: unknown): WardrobeCopy {
  const { version, item, photo } = object(value, ["version", "item", "photo"]);
  if (version !== 1) throw new Error("Unsupported wardrobe transfer version.");
  let picture: WardrobePhoto | null = null;
  if (photo !== null) {
    const { mime, base64 } = object(photo, ["mime", "base64"]);
    if ((mime !== "image/png" && mime !== "image/jpeg") || typeof base64 !== "string" ||
      base64.length > wardrobeWireLimit - 8000 || !/^(?:[A-Za-z0-9+/]+={0,2})$/.test(base64))
      throw new Error("Invalid wardrobe photo.");
    picture = { mime, base64 };
    const { bytes } = wardrobePhotoBytes(picture);
    if (photoBase64(bytes) !== base64) throw new Error("Invalid wardrobe photo encoding.");
  }
  return { version, item: parseWardrobeItem(item), photo: picture };
}
function photoBase64(bytes: Uint8Array): string {
  let chunks = "";
  for (let at = 0; at < bytes.length; at += 8192) chunks += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(chunks);
}
export function copyWardrobe(item: WardrobeItem, photo?: { mime: string; bytes: Uint8Array } | null): WardrobeCopy {
  const copy = { version: 1 as const, item: parseWardrobeItem(item), photo: null as WardrobePhoto | null };
  if (photo) {
    if (photo.mime !== "image/jpeg" && photo.mime !== "image/png") throw new Error("Unsupported wardrobe photo.");
    copy.photo = { mime: photo.mime, base64: photoBase64(photo.bytes) };
  }
  return copy;
}
export function wardrobeDigest(copy: WardrobeCopy): Promise<string> {
  return contentSha256(JSON.stringify(copy));
}
export function decideWardrobe(base: string | null, incoming: string, current: string | null, archive: boolean,
  incomingPhoto: boolean, currentPhoto: boolean): WardrobeApply {
  if (archive) return "conflict"; // Never resurrect a deleted item.
  if (current === incoming) return "exists";
  if (current === null) return base === null ? "inserted" : "conflict";
  if (base === null) return "conflict"; // No proven shared state to overwrite.
  if (incoming === base) return "retained";
  if (current !== base || currentPhoto && !incomingPhoto) return "conflict"; // No implicit removal.
  return "updated";
}
export function decodeWardrobeCommand(value: unknown): { copy: WardrobeCopy; base: string | null } {
  const { copy, base } = object(value, ["copy", "base"]);
  if (base !== null && (typeof base !== "string" || !wardrobeBase.test(base))) throw new Error("Invalid wardrobe base.");
  return { copy: decodeWardrobe(copy), base };
}
