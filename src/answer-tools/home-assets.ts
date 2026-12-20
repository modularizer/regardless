/** Small, immutable, static home artwork. Never keep unvalidated SVG or metadata from an upload. */
import { createHash, randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";
import { inflateSync } from "node:zlib";
import { appendEvent } from "../events/postgres.js";
import { stripWardrobePhotoMetadata } from "../personal-weather/wardrobe-photo.js";
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";
import { inspectImage } from "../webcams/images.js";
import { isHomeAssetId } from "./home-asset-id.js";

export type HomeAssetMime = "image/png" | "image/jpeg" | "image/svg+xml" | "image/gif";
export const homeAssetMaxBytes = 39_000;
export const homeAssetQuota = 36;
const maxDimension = 1024,
  maxPixels = 512 * 1024;
const svgNamespace = "http://www.w3.org/2000/svg";
export class HomeAssetError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export { isHomeAssetId } from "./home-asset-id.js";
const failSvg = (): never => {
  throw new HomeAssetError("Use a static SVG made from simple paths and shapes, without links, styles, embedded content or animation.");
};
const failRaster = (): never => {
  throw new HomeAssetError("Use a valid static JPEG or non-interlaced PNG within 1024 px and 512K pixels.");
};
const numericSource = "[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[Ee][+-]?[0-9]{1,2})?";
const fullNumeric = new RegExp("^" + numericSource + "$");
const numberList = new RegExp(numericSource, "gy");
const pathTokens = new RegExp("[" + "MmZzLlHhVvCcSsQqTtAa" + "]|" + numericSource, "gy");
const separators = /[ \t\r\n,]*/gy;
const paint = /^(?:none|currentColor|transparent|black|white|red|green|blue|yellow|orange|purple|gray|grey|#[a-fA-F0-9]{3,8})$/;
const paintAttrs = new Set(["fill", "stroke"]);
const visualAttrs = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linejoin",
  "stroke-linecap",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "fill-rule",
]);
const attrsByTag: Record<string, readonly string[]> = {
  svg: ["xmlns", "width", "height", "viewBox"],
  g: [],
  path: ["d"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "x2", "y1", "y2"],
  polyline: ["points"],
  polygon: ["points"],
};
const shapes = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const nonnegative = new Set(["width", "height", "rx", "ry", "r", "stroke-width"]);
function numbers(raw: string, pattern: RegExp, limit: number): string[] {
  const tokens: string[] = [];
  for (let at = 0; at < raw.length;) {
    separators.lastIndex = at;
    at += separators.exec(raw)?.[0].length ?? 0;
    if (at >= raw.length) break;
    pattern.lastIndex = at;
    const token = pattern.exec(raw)?.[0];
    if (!token || tokens.length >= limit || (fullNumeric.test(token) && Math.abs(Number(token)) > 4096)) return failSvg();
    tokens.push(token);
    at += token.length;
  }
  return tokens;
}
function normalizedAttr(key: string, value: string): string {
  if (!value || value.length > 2048) return failSvg();
  if (paintAttrs.has(key)) {
    if (!paint.test(value) || (value.startsWith("#") && ![4, 5, 7, 9].includes(value.length))) return failSvg();
    return value;
  }
  if (key === "xmlns") return value === svgNamespace ? value : failSvg();
  if (key === "viewBox" || key === "points") {
    const tokens = numbers(value, numberList, 384);
    if (
      key === "viewBox"
        ? tokens.length !== 4 || Number(tokens[2]) <= 0 || Number(tokens[3]) <= 0
        : tokens.length < 4 || tokens.length % 2 !== 0
    )
      return failSvg();
    return tokens.join(" ");
  }
  if (key === "d") {
    const tokens = numbers(value, pathTokens, 384);
    if (!/^[Mm]$/.test(tokens[0] ?? "") || tokens.length < 3) return failSvg();
    // Require syntactically complete, bounded coordinate groups, including constrained arc flags.
    const arity: Record<string, number> = { M: 2, Z: 0, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
    let at = 0;
    while (at < tokens.length) {
      const command = tokens[at++]?.toUpperCase() ?? "",
        step = arity[command];
      if (step === undefined) return failSvg();
      const values: number[] = [];
      while (at < tokens.length && fullNumeric.test(tokens[at]!)) values.push(Number(tokens[at++]));
      if (step === 0 ? values.length !== 0 : values.length < step || values.length % step !== 0) return failSvg();
      if (
        command === "A" &&
        values.some((part, i) => ((i % 7 === 3 || i % 7 === 4) && part !== 0 && part !== 1) || ((i % 7 === 0 || i % 7 === 1) && part < 0))
      )
        return failSvg();
    }
    return tokens.join(" ");
  }
  if (key === "stroke-linecap") return ["butt", "round", "square"].includes(value) ? value : failSvg();
  if (key === "stroke-linejoin") return ["miter", "round", "bevel"].includes(value) ? value : failSvg();
  if (key === "fill-rule") return ["nonzero", "evenodd"].includes(value) ? value : failSvg();
  if (!fullNumeric.test(value) || Math.abs(Number(value)) > 4096) return failSvg();
  const n = Number(value);
  if (nonnegative.has(key) && n < 0) return failSvg();
  if (key.endsWith("opacity") && (n < 0 || n > 1)) return failSvg();
  return String(n);
}
function svgDimensions(attrs: Map<string, string>): [number, number] {
  const view = attrs.get("viewBox")?.split(" ").map(Number);
  const width = Number(attrs.get("width") ?? view?.[2]),
    height = Number(attrs.get("height") ?? view?.[3]);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 1 ||
    height < 1 ||
    width > maxDimension ||
    height > maxDimension ||
    width * height > maxPixels
  )
    return failSvg();
  return [width, height];
}

export function sanitizeHomeSvg(input: Buffer): Buffer {
  if (!input.length || input.length > homeAssetMaxBytes) return failSvg();
  let xml: string;
  try {
    xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    return failSvg();
  }
  // Parse a deliberately tiny XML subset and reconstruct just approved tags and canonical attributes.
  // Comments, declarations, XML entities, prefixes and content text are all disallowed.
  if (/[&\0]/u.test(xml)) return failSvg();
  const tags = /<(\/?)([a-z]+)([^<>]*)>/g;
  const attr = /[ \t\r\n]+([a-zA-Z][a-zA-Z0-9-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/gy;
  const stack: string[] = [],
    built: string[] = [];
  let cursor = 0,
    count = 0,
    drawables = 0;
  for (const match of xml.matchAll(tags)) {
    const [, closing, name, raw] = match;
    if (name === undefined || raw === undefined || !Object.hasOwn(attrsByTag, name) || !/^[ \t\r\n]*$/.test(xml.slice(cursor, match.index)))
      return failSvg();
    cursor = match.index + match[0].length;
    if (closing) {
      if (!/^[ \t\r\n]*$/.test(raw) || stack.pop() !== name) return failSvg();
      built.push("</" + name + ">");
      continue;
    }
    if (++count > 128 || stack.length > 8 || (name === "svg" ? count !== 1 : !stack.length || shapes.has(stack.at(-1)!))) return failSvg();
    const self = raw.endsWith("/"),
      fields = self ? raw.slice(0, -1) : raw,
      attrs = new Map<string, string>();
    let at = 0;
    while (at < fields.length && !/^[ \t\r\n]*$/.test(fields.slice(at))) {
      attr.lastIndex = at;
      const parsed = attr.exec(fields),
        key = parsed?.[1],
        value = parsed?.[2] ?? parsed?.[3];
      if (!key || value === undefined || attrs.has(key) || (!attrsByTag[name]!.includes(key) && !visualAttrs.has(key))) return failSvg();
      attrs.set(key, normalizedAttr(key, value.trim()));
      at = attr.lastIndex;
    }
    if (name === "svg") {
      if (self) return failSvg();
      const [width, height] = svgDimensions(attrs);
      attrs.set("xmlns", svgNamespace);
      attrs.set("width", String(width));
      attrs.set("height", String(height));
      if (!attrs.has("viewBox")) attrs.set("viewBox", "0 0 " + width + " " + height);
    } else if (shapes.has(name)) {
      if ((name === "path" && !attrs.has("d")) || (["polygon", "polyline"].includes(name) && !attrs.has("points"))) return failSvg();
      drawables++;
    }
    built.push("<" + name + [...attrs.entries()].map(([key, val]) => " " + key + '="' + val + '"').join("") + (self ? "/>" : ">"));
    if (!self) stack.push(name);
  }
  if (stack.length || !count || !drawables || !/^[ \t\r\n]*$/.test(xml.slice(cursor))) return failSvg();
  const result = Buffer.from(built.join(""), "utf8");
  if (result.length > homeAssetMaxBytes) return failSvg();
  return result;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i >>> 0;
});
function pngCrc(bytes: Buffer, at: number, end: number) {
  let crc = 0xffffffff;
  for (let i = at; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]!) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

function validatePngInflate(bytes: Buffer, width: number, height: number) {
  // Parse the retained image only. Bound actual decompression as well as dimensions.
  const bitDepth = bytes[24],
    color = bytes[25],
    interlace = bytes[28];
  const channels = color === 0 ? 1 : color === 2 ? 3 : color === 3 ? 1 : color === 4 ? 2 : color === 6 ? 4 : 0;
  const depths = color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : [8, 16];
  if (bitDepth === undefined || !depths.includes(bitDepth) || !channels || interlace !== 0 || bytes[26] !== 0 || bytes[27] !== 0)
    return failRaster();
  const stride = 1 + Math.ceil((width * channels * bitDepth) / 8),
    size = stride * height;
  const chunks: Buffer[] = [],
    seen = new Set<string>();
  let closedData = false;
  let paletteSize = 0;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at),
      end = at + 8 + length,
      type = bytes.toString("ascii", at + 4, at + 8);
    if (end + 4 > bytes.length || pngCrc(bytes, at + 4, end) !== bytes.readUInt32BE(end)) return failRaster();
    if (type === "IDAT") {
      if (closedData) return failRaster();
      chunks.push(bytes.subarray(at + 8, end));
    } else {
      if (seen.has(type)) return failRaster();
      seen.add(type);
      if (chunks.length) closedData = true;
      if (["PLTE", "tRNS", "sRGB", "gAMA", "cHRM"].includes(type) && chunks.length) return failRaster();
      if (type === "PLTE") {
        if (color === 0 || color === 4 || length < 3 || length > 768 || length % 3 !== 0 || seen.has("tRNS")) return failRaster();
        paletteSize = length / 3;
      }
      if (
        type === "tRNS" &&
        (color === 0 ? length !== 2 : color === 2 ? length !== 6 : color === 3 ? !paletteSize || length < 1 || length > paletteSize : true)
      )
        return failRaster();
      if (
        (type === "sRGB" && (length !== 1 || bytes[at + 8]! > 3)) ||
        (type === "gAMA" && length !== 4) ||
        (type === "cHRM" && length !== 32)
      )
        return failRaster();
    }
    at = end + 4;
  }
  if (color === 3 && (!paletteSize || paletteSize > 2 ** bitDepth)) return failRaster();
  try {
    const decoded = inflateSync(Buffer.concat(chunks), { maxOutputLength: size });
    if (decoded.length !== size) return failRaster();
    for (let at = 0; at < size; at += stride) if (decoded[at]! > 4) return failRaster();
  } catch {
    return failRaster();
  }
}

function validateHomeJpeg(bytes: Buffer) {
  let at = 2,
    frames = 0,
    scans = 0,
    components = 0;
  while (at < bytes.length) {
    if (bytes[at++] !== 255) return failRaster();
    while (bytes[at] === 255) at++;
    const marker = bytes[at++];
    if (marker === 217) {
      if (at === bytes.length && frames === 1 && scans > 0) return;
      return failRaster();
    }
    // Limit to Huffman coding, quantization, scan/frame and restart interval segments.
    if (marker === undefined || ![0xc0, 0xc1, 0xc2, 0xc4, 0xda, 0xdb, 0xdd].includes(marker) || at + 2 > bytes.length) return failRaster();
    const size = bytes.readUInt16BE(at),
      end = at + size;
    if (size < 2 || end > bytes.length) return failRaster();
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (++frames !== 1 || size < 8 || bytes[at + 2] !== 8) return failRaster();
      components = bytes[at + 7]!;
      if (![1, 3, 4].includes(components) || size !== 8 + 3 * components) return failRaster();
      let blocks = 0;
      for (let c = 0; c < components; c++) {
        const factor = bytes[at + 9 + c * 3]!,
          h = factor >>> 4,
          v = factor & 15;
        if (h < 1 || h > 4 || v < 1 || v > 4 || bytes[at + 10 + c * 3]! > 3) return failRaster();
        blocks += h * v;
      }
      if (blocks > 10) return failRaster();
    }
    if (marker === 0xdd && size !== 4) return failRaster();
    at = end;
    if (marker === 0xda) {
      const inScan = bytes[end - size + 2]!;
      if (!frames || ++scans > 32 || inScan < 1 || inScan > components || size !== 6 + 2 * inScan) return failRaster();
      for (;;) {
        if (at + 1 >= bytes.length) return failRaster();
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
    }
  }
  return failRaster();
}

const failGif = (): never => {
  throw new HomeAssetError("Use a valid, small GIF with at most 36 frames and 2 million total frame pixels.");
};
const maxGifFrames = 36,
  maxGifFramePixels = 2_000_000;

function validateGifLzw(data: Buffer, min: number, pixels: number, colors: number): void {
  if (min < 2 || min > 8 || !data.length) return failGif();
  const clear = 1 << min,
    stop = clear + 1;
  // Validate lengths and palette indexes without allocating decompressed pixels.
  const lengths = new Uint32Array(4096),
    first = new Uint8Array(4096);
  for (let i = 0; i < clear; i++) {
    lengths[i] = 1;
    first[i] = i;
  }
  let bits = min + 1,
    next = stop + 1,
    prior = -1,
    offset = 0,
    produced = 0;
  const pull = () => {
    const b = offset >>> 3,
      offsetInByte = offset & 7;
    const value = ((data[b] ?? 0) | ((data[b + 1] ?? 0) << 8) | ((data[b + 2] ?? 0) << 16)) >>> offsetInByte;
    offset += bits;
    return value & ((1 << bits) - 1);
  };
  if (pull() !== clear) return failGif();
  while (offset + bits <= data.length * 8) {
    const code = pull();
    if (code === clear) {
      bits = min + 1;
      next = stop + 1;
      prior = -1;
      continue;
    }
    if (code === stop) {
      if (produced !== pixels || data.length * 8 - offset >= 8) return failGif();
      return;
    }
    const special = code === next && prior !== -1 && next < 4096;
    if (!(code < next || special) || (code < clear && code >= colors)) return failGif();
    const codeLength = special ? lengths[prior]! + 1 : lengths[code]!;
    const start = special ? first[prior]! : first[code]!;
    produced += codeLength;
    if (!codeLength || produced > pixels) return failGif();
    if (prior !== -1 && next < 4096) {
      lengths[next] = lengths[prior]! + 1;
      first[next] = first[prior]!;
      if (++next === 1 << bits && bits < 12) bits++;
    }
    if (start >= colors) return failGif();
    prior = code;
  }
  return failGif();
}

export function sanitizeHomeGif(bytes: Buffer): Buffer {
  const header = bytes.toString("ascii", 0, 6);
  if (bytes.length < 14 || bytes.length > homeAssetMaxBytes || !["GIF87a", "GIF89a"].includes(header)) return failGif();
  const width = bytes.readUInt16LE(6),
    height = bytes.readUInt16LE(8),
    packed = bytes[10]!;
  const globalColors = packed & 128 ? 1 << ((packed & 7) + 1) : 0;
  if (
    !width ||
    !height ||
    width > maxDimension ||
    height > maxDimension ||
    width * height > maxPixels ||
    (globalColors && bytes[11]! >= globalColors)
  )
    return failGif();
  let at = 13 + globalColors * 3,
    frames = 0,
    pixelBudget = 0,
    loop: Buffer | null = null,
    pending: Buffer | null = null;
  if (at >= bytes.length) return failGif();
  const output = [Buffer.from("GIF89a", "ascii"), bytes.subarray(6, at)],
    headerCount = output.length;
  function blocks() {
    const parts: Buffer[] = [];
    for (; at < bytes.length;) {
      const size = bytes[at++]!;
      if (!size) return parts;
      if (at + size > bytes.length) return failGif();
      parts.push(bytes.subarray(at, at + size));
      at += size;
    }
    return failGif();
  }
  while (at < bytes.length) {
    const begin = at,
      tag = bytes[at++];
    if (tag === 0x3b) {
      if (at !== bytes.length || !frames || pending) return failGif();
      if (loop && frames > 1) output.splice(headerCount, 0, loop);
      output.push(Buffer.from([0x3b]));
      return Buffer.concat(output);
    }
    if (tag === 0x21) {
      const kind = bytes[at++];
      if (kind === undefined) return failGif();
      const parts = blocks();
      if (kind === 0xf9) {
        const ctl = parts[0];
        if (pending || parts.length !== 1 || ctl?.length !== 4) return failGif();
        const flags = ctl[0]!;
        if (flags & 0xe0 || ((flags >>> 2) & 7) > 3) return failGif();
        // Omit the user-input flag and clamp zero/very-short delays.
        pending = Buffer.from([0x21, 0xf9, 4, flags & 0xfd, ctl[1]!, ctl[2]!, ctl[3]!, 0]);
        pending.writeUInt16LE(Math.max(4, ctl.readUInt16LE(1)), 4);
      } else if (kind === 0xff) {
        const id = parts[0]?.toString("ascii");
        if ((id === "NETSCAPE2.0" || id === "ANIMEXTS1.0") && parts.length === 2 && parts[1]?.length === 3 && parts[1][0] === 1) {
          if (loop || frames) return failGif();
          loop = Buffer.concat([
            Buffer.from([0x21, 0xff, 11]),
            Buffer.from("NETSCAPE2.0", "ascii"),
            Buffer.from([3]),
            parts[1],
            Buffer.from([0]),
          ]);
        }
      } else if (kind === 0x01) {
        if (parts[0]?.length !== 12) return failGif();
        pending = null; // The graphic control applied to the stripped plain-text block.
      } else if (kind !== 0xfe) return failGif();
      continue;
    }
    if (tag !== 0x2c || at + 9 >= bytes.length) return failGif();
    const left = bytes.readUInt16LE(at),
      top = bytes.readUInt16LE(at + 2),
      w = bytes.readUInt16LE(at + 4),
      h = bytes.readUInt16LE(at + 6),
      frameFlags = bytes[at + 8]!;
    const localColors = frameFlags & 128 ? 1 << ((frameFlags & 7) + 1) : 0,
      colors = localColors || globalColors;
    // Charge full canvas for each frame; decoding may keep a previous canvas for disposal modes.
    pixelBudget += width * height;
    if (
      ++frames > maxGifFrames ||
      pixelBudget > maxGifFramePixels ||
      !w ||
      !h ||
      left + w > width ||
      top + h > height ||
      !colors ||
      frameFlags & 0x18 ||
      (pending && pending[3]! & 1 && pending[6]! >= colors)
    )
      return failGif();
    at += 9 + localColors * 3;
    if (at >= bytes.length) return failGif();
    const min = bytes[at++]!;
    const data = Buffer.concat(blocks());
    validateGifLzw(data, min, w * h, colors);
    if (pending) output.push(pending);
    pending = null;
    output.push(bytes.subarray(begin, at));
  }
  return failGif();
}

export function normalizeHomeAsset(input: unknown): { mime: HomeAssetMime; bytes: Buffer } {
  if (!input || typeof input !== "object" || Array.isArray(input) || Reflect.ownKeys(input).length !== 2)
    throw new HomeAssetError("Send artwork as mime and base64.");
  const mime: unknown = Object.getOwnPropertyDescriptor(input, "mime")?.value;
  const base64: unknown = Object.getOwnPropertyDescriptor(input, "base64")?.value;
  if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/svg+xml" && mime !== "image/gif")
    throw new HomeAssetError("Use PNG, JPEG, GIF, or a simple SVG.");
  if (
    typeof base64 !== "string" ||
    !base64.length ||
    base64.length > 4 * Math.ceil(homeAssetMaxBytes / 3) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  )
    throw new HomeAssetError("Send standard base64 artwork up to 39,000 bytes.");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > homeAssetMaxBytes || bytes.toString("base64") !== base64)
    throw new HomeAssetError("Send standard base64 artwork up to 39,000 bytes.");
  if (mime === "image/svg+xml") return { mime, bytes: sanitizeHomeSvg(bytes) };
  if (mime === "image/gif") return { mime, bytes: sanitizeHomeGif(bytes) };
  try {
    const { width, height } = inspectImage(bytes, mime);
    if (width > maxDimension || height > maxDimension || width * height > maxPixels) return failRaster();
    const stripped = stripWardrobePhotoMetadata(bytes, mime);
    inspectImage(stripped, mime);
    if (mime === "image/png") validatePngInflate(stripped, width, height);
    else validateHomeJpeg(stripped);
    return { mime, bytes: stripped };
  } catch {
    return failRaster();
  }
}

export async function saveHomeAsset(db: Database, input: unknown): Promise<{ id: string; mime: HomeAssetMime }> {
  const { mime, bytes } = normalizeHomeAsset(input),
    owner = personalOwner();
  const digest = createHash("sha256").update(bytes).digest("hex");
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["home-art:" + owner]);
    const existing = await client.query<{ id: string }>(
      "SELECT id::text FROM personal_home_assets WHERE owner_id=$1 AND mime=$2 AND digest=$3",
      [owner, mime, digest],
    );
    if (existing.rows[0]) return { id: existing.rows[0].id, mime };
    const count = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM personal_home_assets WHERE owner_id=$1", [
      owner,
    ]);
    if ((count.rows[0]?.count ?? 0) >= homeAssetQuota) throw new HomeAssetError("This profile has reached its home artwork limit.", 409);
    const id = randomUUID(),
      eventId = randomUUID(),
      at = new Date().toISOString();
    await client.query("INSERT INTO personal_home_assets(id,owner_id,mime,bytes,digest) VALUES($1,$2,$3,$4,$5)", [
      id,
      owner,
      mime,
      bytes,
      digest,
    ]);
    await appendEvent(client, {
      id: eventId,
      type: "home-asset.saved",
      version: 1,
      aggregateId: "home-art:" + id,
      aggregateSequence: 1,
      scope: { ownerId: owner },
      correlationId: eventId,
      occurredAt: at,
      recordedAt: at,
      payload: { assetId: id, mime },
    });
    return { id, mime };
  });
}
export async function readHomeAsset(db: Database, value: unknown): Promise<{ bytes: Buffer; mime: HomeAssetMime } | null> {
  if (!isHomeAssetId(value)) return null;
  return (
    (
      await db.pool.query<{ bytes: Buffer; mime: HomeAssetMime }>(
        "SELECT bytes,mime FROM personal_home_assets WHERE owner_id=$1 AND id=$2",
        [personalOwner(), value],
      )
    ).rows[0] ?? null
  );
}
