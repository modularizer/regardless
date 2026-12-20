/** One-shot cron command or an explicitly launched, non-overlapping local watch process. */
import { setTimeout as pause } from "node:timers/promises";
import { Database } from "../storage/database.js";
import { wakeDueCheckins } from "./checkin-wake.js";
async function main() {
  const args = process.argv.slice(2),
    [mode, flag, raw] = args;
  if (
    (mode !== "--once" && mode !== "--watch") ||
    (mode === "--once" && args.length !== 1) ||
    (mode === "--watch" && args.length !== 1 && (args.length !== 3 || flag !== "--interval-seconds" || !raw || !/^\d{1,3}$/.test(raw)))
  ) {
    throw new Error("Usage: checkins:wake --once | --watch [--interval-seconds N]");
  }
  const interval = raw === undefined ? 30 : Number(raw);
  if (interval < 5 || interval > 300) throw new Error("Watch interval must be from 5 to 300 seconds.");
  const db = new Database(process.env.DATABASE_URL ?? "");
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    if (mode === "--once") {
      console.log(JSON.stringify(await wakeDueCheckins(db, new Date(), { household: true })));
      return;
    }
    let delay = interval;
    while (!controller.signal.aborted) {
      try {
        const result = await wakeDueCheckins(db, new Date(), { household: true });
        if (result.woke) console.log(JSON.stringify(result));
        delay = interval;
      } catch {
        console.error("Unable to record due check-in wakes; retrying.");
        delay = Math.min(delay * 2, 300);
      }
      if (controller.signal.aborted) break;
      try {
        await pause(delay * 1000, undefined, { signal: controller.signal });
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await db.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unable to record due wakes.");
  process.exitCode = 1;
});
