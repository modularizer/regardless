/** Read only embedded, explicitly recorded photo location and capture time. No network or pixel decoding. */
function readTiff(view) {
  if (view.byteLength < 8) return {};
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return {};
  const little = order === 0x4949;
  const u16 = (n) => view.getUint16(n, little);
  const u32 = (n) => view.getUint32(n, little);
  const fits = (start, size) => start >= 8 && start <= view.byteLength - size;
  if (u16(2) !== 42) return {};
  function directory(offset) {
    const tags = new Map();
    if (!fits(offset, 2)) return tags;
    const count = u16(offset);
    if (count > 512 || !fits(offset + 2, count * 12)) return tags;
    for (let i = 0; i < count; i++) {
      const n = offset + 2 + 12 * i;
      const tag = u16(n);
      if (tags.has(tag)) return new Map();
      tags.set(tag, n);
    }
    return tags;
  }
  function pointer(tags, tag) {
    const n = tags.get(tag);
    return n !== undefined && u16(n + 2) === 4 && u32(n + 4) === 1 ? u32(n + 8) : 0;
  }
  function ascii(tags, tag) {
    const n = tags.get(tag);
    if (n === undefined || u16(n + 2) !== 2) return "";
    const size = u32(n + 4);
    if (size < 2 || size > 32) return "";
    const start = size <= 4 ? n + 8 : u32(n + 8);
    if (!fits(start, size) || view.getUint8(start + size - 1) !== 0) return "";
    let value = "";
    for (let i = 0; i < size - 1; i++) {
      const c = view.getUint8(start + i);
      if (c < 32 || c > 126) return "";
      value += String.fromCharCode(c);
    }
    return value;
  }
  function coordinate(tags, tag, max) {
    const n = tags.get(tag);
    if (n === undefined || u16(n + 2) !== 5 || u32(n + 4) !== 3) return null;
    const start = u32(n + 8);
    if (!fits(start, 24)) return null;
    const ratio = (p) => u32(p) / u32(p + 4);
    const d = ratio(start),
      m = ratio(start + 8),
      s = ratio(start + 16);
    const value = d + m / 60 + s / 3600;
    return Number.isFinite(value) && value <= max && m < 60 && s < 60 ? value : null;
  }
  const base = directory(u32(4));
  const exif = directory(pointer(base, 0x8769)),
    gps = directory(pointer(base, 0x8825));
  const result = {};
  const ns = ascii(gps, 1),
    ew = ascii(gps, 3);
  const lat = coordinate(gps, 2, 90),
    lon = coordinate(gps, 4, 180);
  if (lat !== null && lon !== null && /^[NS]$/.test(ns) && /^[EW]$/.test(ew)) {
    result.latitude = ns === "S" ? -lat : lat;
    result.longitude = ew === "W" ? -lon : lon;
  }
  const original = ascii(exif, 0x9003);
  if (/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(original)) {
    const local = original.slice(0, 10).replaceAll(":", "-") + "T" + original.slice(11);
    const check = new Date(local + "Z");
    if (Number.isFinite(+check) && check.toISOString().slice(0, 19) === local && local.slice(0, 4) >= "1900") {
      result.localTime = local;
      const offset = ascii(exif, 0x9011);
      if (/^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/.test(offset) && offset !== "-00:00") {
        result.utcOffset = offset;
        result.capturedAt = new Date(local + offset).toISOString();
      }
    }
  }
  return result;
}
export function readPhotoMetadata(input) {
  const bytes = input instanceof Uint8Array ? input : input instanceof ArrayBuffer ? new Uint8Array(input) : null;
  if (!bytes || bytes.length < 4) return {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function tiff(start, size) {
    return readTiff(new DataView(bytes.buffer, bytes.byteOffset + start, size));
  }
  if (view.getUint16(0) === 0xffd8) {
    for (let n = 2; n + 4 <= bytes.length;) {
      if (bytes[n++] !== 255) return {};
      while (n < bytes.length && bytes[n] === 255) n++;
      const marker = bytes[n++];
      if (marker === 0xda || marker === 0xd9 || n + 2 > bytes.length) return {};
      const size = view.getUint16(n);
      if (size < 2 || n + size > bytes.length) return {};
      if (marker === 0xe1 && size >= 8 && view.getUint32(n + 2) === 0x45786966 && view.getUint16(n + 6) === 0) {
        return tiff(n + 8, size - 8);
      }
      n += size;
    }
  } else if (bytes.length >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    for (let n = 8; n + 12 <= bytes.length;) {
      const size = view.getUint32(n),
        type = view.getUint32(n + 4);
      if (size > bytes.length - n - 12 || type === 0x49454e44) return {};
      if (type === 0x65584966) return size <= 1_048_576 ? tiff(n + 8, size) : {};
      n += size + 12;
    }
  }
  return {};
}
