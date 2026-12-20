/** Copy decoding structures and pixels without EXIF, text or comments. */
import { inspectImageDimensions } from "../webcams/image-dimensions.js";
import { WardrobeError } from "./wardrobe-domain.js";
export type WardrobePhotoType = "image/jpeg" | "image/png";
function join(chunks: Uint8Array[]) {
  const bytes = new Uint8Array(chunks.reduce((count, chunk) => count + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}
/** Copy image pixels and decoding structure, omit EXIF, comments and text before a model request. */
export function stripPrivatePhotoMetadata(bytes: Uint8Array, mime: WardrobePhotoType): Uint8Array {
  inspectImageDimensions(bytes, mime);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Uint8Array[] = [];
  if (mime === "image/png") {
    chunks.push(bytes.subarray(0, 8));
    const supported = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "sRGB", "gAMA", "cHRM"]);
    for (let at = 8; at + 12 <= bytes.length;) {
      const size = view.getUint32(at),
        next = at + 12 + size;
      if (next > bytes.length) throw new WardrobeError("The PNG has an incomplete image chunk.");
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (supported.has(type)) chunks.push(bytes.subarray(at, next));
      at = next;
      if (type === "IEND") return join(chunks);
    }
    throw new WardrobeError("The PNG is incomplete.");
  }
  chunks.push(bytes.subarray(0, 2));
  let at = 2;
  while (at < bytes.length) {
    const begin = at;
    if (bytes[at++] !== 255) throw new WardrobeError("The JPEG has an unexpected segment.");
    while (bytes[at] === 255) at++;
    const marker = bytes[at++];
    if (marker === 217) {
      chunks.push(bytes.subarray(begin, at));
      return join(chunks);
    }
    if (marker === undefined || marker === 0 || at + 2 > bytes.length) break;
    const size = view.getUint16(at),
      end = at + size;
    if (size < 2 || end > bytes.length) break;
    if (!(marker >= 224 && marker <= 239) && marker !== 254) chunks.push(bytes.subarray(begin, end));
    at = end;
    if (marker === 218) {
      const start = at;
      while (at + 1 < bytes.length) {
        if (bytes[at] !== 255) {
          at++;
          continue;
        }
        let next = at + 1;
        while (bytes[next] === 255) next++;
        const value = bytes[next];
        if (value === 0 || (value !== undefined && value >= 208 && value <= 215)) {
          at = next + 1;
          continue;
        }
        break;
      }
      chunks.push(bytes.subarray(start, at));
    }
  }
  throw new WardrobeError("The JPEG is incomplete.");
}
