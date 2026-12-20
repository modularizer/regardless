/** Parse bounded JPEG/PNG headers before decoding or persisting an image. */
export const webcamMaxBytes = 3 * 1024 * 1024;
const signature = [137,80,78,71,13,10,26,10];

function pngDimensions(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 45 || !signature.every((byte,i) => byte === bytes[i])) return null;
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12,16)) !== "IHDR") return null;
  let at = 8;
  let data = false;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const next = at + length + 12;
    if (next > bytes.length || ["acTL", "fcTL", "fdAT"].includes(type)) return null;
    if (type === "IDAT" && length > 0) data = true;
    if (type === "IEND") return data && length === 0 && next === bytes.length ? [view.getUint32(16), view.getUint32(20)] : null;
    at = next;
  }
  return null;
}

function jpegDimensions(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9) return null;
  let at = 2;
  let dimensions: [number, number] | null = null;
  while (at + 3 < bytes.length) {
    if (bytes[at++] !== 0xff) return null;
    while (bytes[at] === 0xff) at++;
    const type = bytes[at++];
    if (type === undefined || at + 2 > bytes.length) return null;
    const length = view.getUint16(at);
    if (length < 2 || at + length > bytes.length - 2) return null;
    if (type === 0xda) return dimensions;
    if ([0xc0, 0xc1, 0xc2].includes(type)) {
      if (length < 8 || dimensions) return null;
      dimensions = [view.getUint16(at + 5), view.getUint16(at + 3)];
    }
    at += length;
  }
  return null;
}

export function inspectImageDimensions(bytes: Uint8Array, declaredMime?: string) {
  if (!bytes.length || bytes.length > webcamMaxBytes) throw new Error("Image exceeds the 3 MiB limit or is empty");
  const png = pngDimensions(bytes);
  const size = png ?? jpegDimensions(bytes);
  const mime: "image/png" | "image/jpeg" = png ? "image/png" : "image/jpeg";
  const width = size?.[0] ?? 0,
    height = size?.[1] ?? 0;
  if (!size || (declaredMime && declaredMime !== mime)) throw new Error("Expected a static JPEG or PNG snapshot matching its content type");
  if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 8388608)
    throw new Error("Image dimensions exceed the webcam archive limit");
  return { mime, width, height };
}
