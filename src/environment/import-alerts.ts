/** Import notices the host owner is authorized to retain; never send alerts. */
import { readFile, stat } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { parseNotice, saveNotice } from "./alert-records.js";
const file = process.argv[2];
if (!file) throw new Error("Usage: npm run alerts:import -- /path/to/notices.json");
if ((await stat(file)).size > 4_000_000) throw new Error("Import exceeds 4 MB");
const data: unknown = JSON.parse(await readFile(file, "utf8"));
if (!Array.isArray(data) || !data.length || data.length > 500) throw new Error("Provide one to 500 notices");
const now = new Date(),
  notices = data.map((raw) => parseNotice(raw, now));
const db = new Database(process.env.DATABASE_URL ?? "");
let inserted = 0,
  duplicates = 0;
try {
  for (const notice of notices) {
    if (await saveNotice(db, notice)) inserted++;
    else duplicates++;
  }
} finally {
  await db.close();
}
console.log(JSON.stringify({ inserted, duplicates }));
