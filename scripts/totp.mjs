/** RFC 6238 TOTP and RFC 4648 base32 helpers for Google Authenticator pairing. */
import { createHmac, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function encodeBase32(bytes) {
  let bits = 0,
    value = 0,
    out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

export function decodeBase32(text) {
  const clean = String(text)
    .toUpperCase()
    .replace(/[\s=-]+/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error("Invalid base32 secret.");
  let bits = 0,
    value = 0;
  const out = [];
  for (const char of clean) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function hotp(secretBytes, counter, digits = 6) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secretBytes).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totp(secret, timeMs = Date.now(), stepSeconds = 30, digits = 6) {
  return hotp(decodeBase32(secret), Math.floor(timeMs / 1000 / stepSeconds), digits);
}

/** Return the matching time step, or null. Callers handle single-use replay separately. */
export function totpMatch(secret, code, timeMs = Date.now(), stepSeconds = 30, window = 1, digits = 6) {
  if (typeof code !== "string" || !new RegExp(`^\\d{${digits}}$`).test(code)) return null;
  let bytes;
  try {
    bytes = decodeBase32(secret);
  } catch {
    return null;
  }
  const step = Math.floor(timeMs / 1000 / stepSeconds);
  const offered = Buffer.from(code);
  let match = null;
  for (let offset = -window; offset <= window; offset++) {
    const candidate = hotp(bytes, step + offset, digits);
    if (timingSafeEqual(Buffer.from(candidate), offered) && match === null) match = step + offset;
  }
  return match;
}

export function base32Secret(bytes = 20) {
  const data = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(data);
  return encodeBase32(data);
}
