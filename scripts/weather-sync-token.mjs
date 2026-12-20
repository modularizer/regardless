// Show a new high-entropy pairing token and its SHA-256 hash; persist neither.
import { randomBytes, createHash } from "node:crypto";
const options = process.argv.slice(2);
if (options.length > 1 || (options.length && options[0] !== "--personal"))
  throw new Error("Use npm run sync:token or npm run sync:token -- --personal");
const token = randomBytes(32).toString("base64url");
console.log("Keep this token private:", token);
console.log((options.length ? "REGARDLESS_PERSONAL_SYNC_TOKEN_SHA256=" : "REGARDLESS_SYNC_TOKEN_SHA256=") + createHash("sha256").update(token, "ascii").digest("hex"));
