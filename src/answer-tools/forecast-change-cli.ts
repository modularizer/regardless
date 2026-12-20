import { readPushStatus, sendProfilePush } from "../notifications/web-push.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
/** One explicit forecast-watch evaluation pass. Schedule this separately from collection. */
import { Database } from "../storage/database.js";
import { runForecastChangeWatches } from "./forecast-change-watches.js";
async function main() {
  if (process.argv.slice(2).join(" ") !== "--once") throw new Error("Usage: forecast-change-cli.js --once");
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    console.log(
      JSON.stringify(
        await runForecastChangeWatches(db, new Date(), async (owners) => {
          for (const owner of owners)
            try {
              await withPersonalOwner(owner, async () => {
                const push = await readPushStatus(db);
                if (push.available && push.subscriptions)
                  await sendProfilePush(db, {
                    title: "Forecast changed",
                    body: "Open Regardless to see what changed.",
                    path: "/ask.html",
                    actions: [{ action: "open", title: "Open Regardless", path: "/ask.html" }],
                  });
              });
            } catch {
              console.warn("A push attempt failed. The forecast notice is still in Regardless.");
            }
        }),
      ),
    );
  } finally {
    await db.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Forecast change evaluation failed.");
  process.exitCode = 1;
});
