/** Collect once for the owner-configured watch list; schedule externally if desired. */
import { readFile, stat } from "node:fs/promises";
import { collectQuakes } from "../environment/earthquake-day.js";
import { collectAlerts } from "../environment/alert-day.js";
import { collectStorms } from "../environment/storm-day.js";
import { collectSurface } from "../environment/surface.js";
import { collectEnvironment } from "../environment/archive.js";
import { runPublicForecastRecovery } from "../agent-sources/public-forecast-recovery.js";
import { Database } from "../storage/database.js";
import { collectPublicForecastPages, publicPagesEnabled } from "../answer-tools/default-page-forecasts.js";
import { resolvePoint } from "../weather/location.js";
import { items, record } from "../weather/model.js";
import { locationKey } from "./snapshots.js";
import { expandWatchPlan, watchPlanPreview } from "./watch-plan.js";
import { appendCapture, readLiveCapture, readPublishedCapture } from "./snapshots.js";

import { nwsSource } from "../weather/nws.js";

const path = process.argv[2];
if (!path || process.argv.slice(3).some((x) => x !== "--preview" && x !== "--weather-gov"))
  throw new Error("Usage: npm run archive:collect -- /path/to/watch-locations.json [--preview] [--weather-gov]");
if ((await stat(path)).size > 16_384) throw new Error("Watch-list file is too large");
const raw: unknown = JSON.parse(await readFile(path, "utf8"));
if (process.argv.includes("--preview")) {
  console.log(JSON.stringify(watchPlanPreview(raw), null, 2));
  process.exit(0);
}
const unique = expandWatchPlan(raw);
const db = new Database(process.env.DATABASE_URL ?? "");
let appended = 0,
  unchanged = 0,
  failed = 0,
  environmentAppended = 0,
  environmentUnchanged = 0,
  environmentFailed = 0,
  publicPageReady = 0,
  publicPageUnavailable = 0;
let publicPageRecovery: Awaited<ReturnType<typeof runPublicForecastRecovery>> = null;
try {
  for (const location of unique.values()) {
    try {
      if (await appendCapture(db, location, await readLiveCapture(location))) appended++;
      else unchanged++;
    } catch (error) {
      failed++;
      console.error("Capture failed:", error instanceof Error ? error.message : "Unexpected error");
    }
  }
  if (process.argv.includes("--weather-gov"))
    for (const location of unique.values()) {
      try {
        if (await appendCapture(db, location, await readPublishedCapture(location), nwsSource)) appended++;
        else unchanged++;
      } catch (error) {
        failed++;
        console.error("Weather.gov capture failed:", error instanceof Error ? error.message : "Unexpected error");
      }
    }
  if (publicPagesEnabled()) {
    const grouped = record(raw);
    const entries = Array.isArray(raw) ? raw : items(grouped.places);
    const supplied = new Map(
      entries.flatMap((entry) => {
        const row = record(entry);
        if (typeof row.latitude !== "number" || typeof row.longitude !== "number") return [];
        return [[locationKey({ latitude: row.latitude, longitude: row.longitude }), row] as const];
      }),
    );
    for (const [key, location] of unique) {
      try {
        const fields = supplied.get(key);
        const timezone =
          typeof fields?.timezone === "string" ? fields.timezone : (await resolvePoint(location.latitude, location.longitude)).timezone;
        const pages = await collectPublicForecastPages(db, { ...fields, ...location, timezone });
        publicPageReady += pages.filter((page) => page.state === "ready").length;
        publicPageUnavailable += pages.filter((page) => page.state === "unavailable").length;
      } catch {
        publicPageUnavailable++;
      }
    }
  }
  // Keep the region's primary forecasts ahead of optional sources when quotas are tight.
  for (const location of unique.values()) {
    const context = (
      await Promise.all([
        collectEnvironment(db, location),
        collectSurface(db, location),
        collectStorms(db, location),
        collectAlerts(db, location),
        collectQuakes(db, location),
      ])
    ).flat();
    for (const result of context) {
      if (result.status === "rejected") {
        environmentFailed++;
        console.error("Environmental capture failed:", result.reason instanceof Error ? result.reason.message : "Unexpected error");
      } else if (result.value) environmentAppended++;
      else environmentUnchanged++;
    }
  }
  try {
    publicPageRecovery = await runPublicForecastRecovery(db);
  } catch {
    console.error("Public forecast recovery worker unavailable");
  }
} finally {
  await db.close();
}
console.log(
  JSON.stringify({
    watched: unique.size,
    appended,
    unchanged,
    failed,
    environmentAppended,
    environmentUnchanged,
    environmentFailed,
    publicPageReady,
    publicPageUnavailable,
    publicPageRecovery,
  }),
);
if (failed || environmentFailed) process.exitCode = 1;
