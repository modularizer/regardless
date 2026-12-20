/** Opt-in operator capture. The archived NOAA grid is global; no device location is recorded. */
import { Database } from "../storage/database.js";
import { captureAuroraForecast } from "./archive.js";
async function main() {
  if (process.argv.length !== 2) throw new Error("Usage: npm run aurora:collect");
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    const { id, forecast } = await captureAuroraForecast(db, { latitude: 0, longitude: 0 });
    console.log(
      JSON.stringify({
        id,
        source: forecast.source,
        retrievedAt: forecast.retrievedAt,
        validAt: forecast.validAt,
        observedInputAt: forecast.observedInputAt,
      }),
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Aurora capture failed.");
  process.exitCode = 1;
});
