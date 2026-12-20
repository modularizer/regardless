/** Local operator-only intake for explicitly checked daily maxima, never model or spot-read data. */
import { readFile, stat } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { record } from "../weather/model.js";
import { recordVerifiedDailyHighs } from "./forecast-calibration-archive.js";

async function main() {
  const path = process.argv[2];
  if (!path || process.argv.length !== 3)
    throw new Error("Usage: node dist/answer-tools/forecast-calibration-cli.js <verified-highs.json>");
  const details = await stat(path);
  if (!details.isFile() || details.size > 128 * 1024) throw new Error("Provide a regular JSON file of at most 128 KiB.");
  const raw = await readFile(path);
  if (raw.length > 128 * 1024) throw new Error("The JSON file grew past 128 KiB.");
  const { location, days } = record(JSON.parse(raw.toString("utf8")));
  const { latitude, longitude, timezone } = record(location);
  if (typeof latitude !== "number" || typeof longitude !== "number" || typeof timezone !== "string" || !Array.isArray(days))
    throw new Error("Provide exact numeric latitude/longitude, timezone and a verified days array.");
  const batch = days.map((item: unknown) => {
    const { date, measuredHighC, observationSource, evidenceRef, verifiedAt } = record(item);
    if (
      typeof date !== "string" ||
      typeof measuredHighC !== "number" ||
      typeof observationSource !== "string" ||
      typeof evidenceRef !== "string" ||
      typeof verifiedAt !== "string"
    )
      throw new Error("Invalid verified day.");
    return { date, measuredHighC, observationSource, evidenceRef, verifiedAt };
  });
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    const inserted = await recordVerifiedDailyHighs(db, { latitude, longitude, timezone }, batch);
    process.stdout.write(JSON.stringify({ inserted, alreadyRecorded: batch.length - inserted }) + "\n");
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
