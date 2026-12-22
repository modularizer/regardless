/** Host-side gateway entry point. Compose loads the same generated .env. */
import { fileURLToPath } from "node:url";
import { ensureRemoteAccessSecret } from "./remote-access-secret.mjs";
const root=fileURLToPath(new URL("../",import.meta.url));
try {
  ensureRemoteAccessSecret(root);
  try { process.loadEnvFile(fileURLToPath(new URL("../.env",import.meta.url))); }
  catch (error) { if(error?.code!=="ENOENT")throw error; }
} catch {
  console.error("Could not prepare remote access settings. Check the private .env file.");
  process.exitCode=1;
}
if(!process.exitCode)await import("../dist/answer-tools/agent-gateway.js");
