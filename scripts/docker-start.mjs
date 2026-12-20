/** Container entry: install the schema into an empty archive, then start the server. */
import { initializeArchive } from "./init-db.mjs";

try {
  const mode = process.argv.slice(2);
  if (mode.length > 1 || (mode.length === 1 && mode[0] !== "--init-only")) throw new Error("Unknown Docker startup mode.");
  if (await initializeArchive(process.env.DATABASE_URL)) console.log("Initialized the local archive.");
  if (!mode.length) await import("../dist/server/main.js");
} catch (error) {
  console.error(`Start: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
