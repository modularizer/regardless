import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const passwordKey = "REGARDLESS_ADMIN_PASSWORD_HASH";
const tokenKey = "REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256";
const hashPattern = /^scrypt-v1:([0-9a-f]{32}):([0-9a-f]{64})$/;
const secretPattern = /^[a-zA-Z0-9_-]{43}$/;
const options = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const usablePassword = (input: unknown): input is string =>
  typeof input === "string" && input.length >= 12 && Buffer.byteLength(input) <= 512 && !/[\u0000-\u001f\u007f]/.test(input);
const derive = (input: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(input, salt, 32, options, (error, key) => (error ? reject(error) : resolve(key)));
  });

export function adminPasswordConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[passwordKey] !== undefined && env[passwordKey] !== "";
}

export function adminLoginTokenConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[tokenKey] !== undefined && env[tokenKey] !== "";
}

export async function hashAdminPassword(password: string) {
  if (!usablePassword(password)) throw new Error("Use at least 12 characters (maximum 512 bytes; no control characters).");
  const salt = randomBytes(16);
  return "scrypt-v1:" + salt.toString("hex") + ":" + (await derive(password, salt)).toString("hex");
}

let pending = false;
const attempts: number[] = [];
export async function verifyAdminPassword(password: unknown, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const hash = hashPattern.exec(env[passwordKey] ?? "");
  if (!hash || !hash[1] || !hash[2] || !usablePassword(password)) return false;
  const now = Date.now();
  while (attempts.length && attempts[0]! <= now - 60_000) attempts.shift();
  if (pending || attempts.length >= 6) return false;
  attempts.push(now);
  pending = true;
  try {
    const match = timingSafeEqual(await derive(password, Buffer.from(hash[1], "hex")), Buffer.from(hash[2], "hex"));
    if (match) attempts.length = 0;
    return match;
  } finally {
    pending = false;
  }
}

export function createAdminLoginToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}
export function hasAdminLoginToken(token: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  const hash = env[tokenKey];
  if (
    typeof token !== "string" ||
    !secretPattern.test(token) ||
    !hash ||
    !/^[0-9a-f]{64}$/.test(hash) ||
    [env.REGARDLESS_AGENT_TOKEN, env.REGARDLESS_OUTFIT_BOT_TOKEN].includes(token)
  )
    return false;
  return timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(hash, "hex"));
}
