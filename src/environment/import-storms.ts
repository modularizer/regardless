/** CLI for authorized storm observations and explicitly sourced numeric hail forecasts. */
import { readFile, stat } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { parseStormRecord, saveStormRecord } from "./storm-records.js";

const file = process.argv[2];
if (!file) throw new Error("Usage: npm run storms:import -- /path/to/reports.json");
if ((await stat(file)).size > 2_000_000) throw new Error("Import exceeds 2 MB");
const data: unknown = JSON.parse(await readFile(file, "utf-8"));
if (!Array.isArray(data) || !data.length || data.length > 5000) throw new Error("Provide one to 5000 storm records");
const now = new Date(),
  records = data.map((raw) => parseStormRecord(raw, now));
const db = new Database(process.env.DATABASE_URL ?? "");
let inserted = 0,
  duplicates = 0;
try {
  for (const report of records) {
    if (await saveStormRecord(db, report)) inserted++;
    else duplicates++;
  }
} finally {
  await db.close();
}
console.log(JSON.stringify({ inserted, duplicates }));
