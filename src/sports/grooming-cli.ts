import { Database } from "../storage/database.js";
import { configuredGroomingSources, publicGroomingSource, syncGroomingSource } from "./grooming-connector.js";
async function main() {
  const [command, id, extra] = process.argv.slice(2);
  if (command === "list" && id === undefined) {
    console.log(JSON.stringify((await configuredGroomingSources()).map(publicGroomingSource), null, 2));
    return;
  }
  if (command !== "sync" || !id || extra !== undefined) throw new Error("Usage: npm run grooming -- list | sync SOURCE_ID");
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    console.log(JSON.stringify(await syncGroomingSource(db, id), null, 2));
  } finally {
    await db.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The grooming command failed.");
  process.exitCode = 1;
});
