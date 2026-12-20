export function encodeBase32(bytes: Uint8Array): string;
export function decodeBase32(text: string): Buffer;
export function hotp(secretBytes: Buffer, counter: number, digits?: number): string;
export function totp(secret: string, timeMs?: number, stepSeconds?: number, digits?: number): string;
export function totpMatch(
  secret: string,
  code: string,
  timeMs?: number,
  stepSeconds?: number,
  window?: number,
  digits?: number,
): number | null;
export function base32Secret(bytes?: number): string;
