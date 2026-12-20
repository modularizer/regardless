/** Local operator entry point for sensors or scripts. No arbitrary network fetching or scheduled job. */
import { readFile, stat } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { savePersonalWeather } from "./log.js";

async function main() {
  const [file, extra] = process.argv.slice(2);
  if (!file || extra !== undefined) throw new Error("Usage: npm run metrics:record -- ENTRY.json");
  const info = await stat(file);
  if (!info.isFile() || info.size > 65536) throw new Error("Use a regular JSON file smaller than 64 KiB.");
  const data = await readFile(file);
  if (data.byteLength > 65536) throw new Error("Use a JSON file smaller than 64 KiB.");
  const input: unknown = JSON.parse(data.toString("utf8"));
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    console.log(JSON.stringify(await savePersonalWeather(db, input)));
  } finally {
    await db.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not record the entry.");
  process.exitCode = 1;
});
