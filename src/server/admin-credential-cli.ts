/** Run from the checkout root. No cleartext password/token is written to disk. */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { randomBytes } from "node:crypto";
import { lstat, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createAdminLoginToken, hashAdminPassword } from "./admin-password.js";

async function store(key: string, value: string) {
  const lockPath = ".env.admin-lock";
  const lock = await open(lockPath, "wx", 0o600);
  const temp = ".env.admin-" + randomBytes(10).toString("hex");
  try {
    const info = await lstat(".env").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    });
    if (info && !info.isFile()) throw new Error(".env must be a regular file, not a symlink.");
    const prior = info ? await readFile(".env", "utf8") : "";
    // Keep unrelated settings intact, including their line endings. Reject an ambiguous multiline admin assignment.
    const pattern = new RegExp("^([ \\t]*(?:export[ \\t]+)?" + key + "[ \\t]*=[ \\t]*)([^\\r\\n]*)", "gm");
    const previous = [...prior.matchAll(pattern)];
    if (previous.some((m) => !/^(?:[a-z0-9:-]*|"[a-z0-9:-]*"|'[a-z0-9:-]*')(?:[ \t]*(?:#.*)?)$/i.test(m[2] ?? "")))
      throw new Error("Remove the malformed " + key + " entry from .env first.");
    if (previous.length > 1) throw new Error("Remove duplicate " + key + " entries from .env first.");
    const entry = key + "=" + value;
    const next = previous.length ? prior.replace(pattern, entry) : prior + (prior && !prior.endsWith("\n") ? "\n" : "") + entry + "\n";
    await writeFile(temp, next, { flag: "wx", mode: 0o600 });
    await rename(temp, ".env");
  } finally {
    await unlink(temp).catch(() => {});
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}
async function password() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error("Run this command in an interactive terminal.");
  const muted = new Writable({
    write(_chunk, _encoding, finish) {
      finish();
    },
  });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 });
  const interrupt = new AbortController();
  rl.on("SIGINT", () => interrupt.abort());
  const ask = async (label: string) => {
    process.stderr.write(label);
    try {
      return await rl.question("", { signal: interrupt.signal });
    } finally {
      process.stderr.write("\n");
    }
  };
  try {
    const first = await ask("Admin password: ");
    const confirm = await ask("Repeat password: ");
    if (first !== confirm) throw new Error("Passwords don’t match. Nothing was changed.");
    return hashAdminPassword(first);
  } finally {
    rl.close();
  }
}
const mode = process.argv[2];
try {
  if (mode === "password") {
    await store("REGARDLESS_ADMIN_PASSWORD_HASH", await password());
    console.log("Password hash saved in .env. Restart Regardless to use it.");
  } else if (mode === "token") {
    if (!process.stdout.isTTY) throw new Error("Run this command in a private interactive terminal.");
    const { token, hash } = createAdminLoginToken();
    await store("REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256", hash);
    console.log("Login token (shown once): " + token + "\nOnly its hash was saved in .env. Restart Regardless to use it.");
  } else throw new Error("Run npm run admin:password or npm run admin:token.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not set admin credentials.");
  process.exitCode = 1;
}
