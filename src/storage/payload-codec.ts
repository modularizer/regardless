import { promisify, TextDecoder } from "node:util";
import { gunzip, gzip } from "node:zlib";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const maxPayloadBytes = 4_000_000;

export interface StoredPayload {
  text: string | null;
  gzip: Buffer | null;
}

/** Encode the exact input string. Hash/deduplicate the original text, never the gzip bytes. */
export async function encodePayload(body: string): Promise<StoredPayload> {
  const size = Buffer.byteLength(body, "utf8");
  if (size > maxPayloadBytes) throw new Error("Archive payload exceeds 4 MB");
  // A gzip member needs at least 20 bytes, even before its payload.
  const raw = Buffer.from(body, "utf8");
  if (raw.toString("utf8") !== body) throw new Error("Archive payload is not valid UTF-8 text");
  if (size <= 20) return { text: body, gzip: null };
  const compressed = await gzipAsync(raw, { level: 5, maxOutputLength: maxPayloadBytes + 64_000 });
  return compressed.length < size ? { text: null, gzip: compressed } : { text: body, gzip: null };
}

/** Existing text rows remain untouched. Bound both input and inflated output for gzip rows. */
export async function decodePayload(text: string | null, gzipBytes: Buffer | null): Promise<string> {
  if (text !== null && gzipBytes === null && typeof text === "string") return text;
  if (text !== null || gzipBytes === null || !Buffer.isBuffer(gzipBytes))
    throw new Error("Archive payload must have exactly one stored representation");
  if (gzipBytes.length < 20 || gzipBytes.length > maxPayloadBytes) throw new Error("Archive gzip payload has an invalid size");
  try {
    const raw = await gunzipAsync(gzipBytes, { maxOutputLength: maxPayloadBytes });
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch (cause) {
    throw new Error("Archive gzip payload is corrupt or exceeds 4 MB when inflated", { cause });
  }
}
