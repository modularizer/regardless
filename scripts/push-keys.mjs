/** Local setup-only VAPID provisioning. Repeated starts never rotate an existing pair. */
import { createECDH, randomBytes } from "node:crypto";
import { closeSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseHostEnv } from "./host-env.mjs";

const publicName = "WEB_PUSH_VAPID_PUBLIC_KEY",
  privateName = "WEB_PUSH_VAPID_PRIVATE_KEY",
  subjectName = "WEB_PUSH_VAPID_SUBJECT";
const defaultSubject = "https://github.com/modularizer/regardless";

export function ensurePushKeys(root, env = process.env) {
  const local = join(root, ".env"),
    lockPath = join(root, ".env.admin-lock");
  const lock = openSync(lockPath, "wx", 0o600);
  const temporary = join(root, ".env.push-" + randomBytes(9).toString("hex"));
  try {
    let existing = "";
    try {
      if (!lstatSync(local).isFile()) throw new Error("Keep .env as a regular file, not a link.");
      existing = readFileSync(local, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const file = parseHostEnv(existing);
    const pub = env[publicName] ?? file[publicName],
      key = env[privateName] ?? file[privateName];
    if (!!pub !== !!key) throw new Error("The push key pair is incomplete. Restore the missing key before rerunning setup.");
    const additions = [];
    if (!(env[subjectName] ?? file[subjectName])) additions.push(subjectName + "=" + defaultSubject);
    if (!pub) {
      if (
        file[publicName] !== undefined ||
        file[privateName] !== undefined ||
        env[publicName] !== undefined ||
        env[privateName] !== undefined
      )
        throw new Error("Remove blank VAPID key entries or provide both keys, then rerun setup.");
      const ecdh = createECDH("prime256v1");
      const pubkey = ecdh.generateKeys();
      const secret = ecdh.getPrivateKey();
      const normalized = Buffer.concat([Buffer.alloc(32 - secret.length), secret]);
      additions.push(publicName + "=" + pubkey.toString("base64url"), privateName + "=" + normalized.toString("base64url"));
    }
    if (!additions.length) return false;
    writeFileSync(temporary, existing + (existing && !existing.endsWith("\n") ? "\n" : "") + additions.join("\n") + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temporary, local);
    return true;
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      /* Nothing staged. */
    }
    closeSync(lock);
    try {
      unlinkSync(lockPath);
    } catch {
      /* Let next setup report stale lock rather than overwrite. */
    }
  }
}
