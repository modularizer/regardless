/** Authorized grooming feeds. */
import { loadReports, request } from "./sports-reports.js";
import { button, dtFull, el, get, state } from "./sports-state.js";

const feedDialog = get("sports-feeds"),
  feedStatus = get("sports-feed-status");

async function openFeeds() {
  feedDialog.showModal();
  const list = get("sports-feed-list");
  list.replaceChildren();
  feedStatus.textContent = "Checking configured feeds…";
  try {
    const { sources } = await request("./groomingFeeds");
    if (!feedDialog.open) return;
    feedStatus.textContent = sources.length
      ? "Saved feed reports appear alongside yours, with their source labeled."
      : "No approved sync feeds are configured yet.";
    for (const source of sources) {
      const row = el("section", "", "sports-feed-source"),
        details = el("div");
      details.append(el("strong", source.label), el("small", source.area));
      const sync = button("Sync now", async () => {
        if (sync.disabled) return;
        sync.disabled = true;
        feedStatus.textContent = "Checking " + source.label + "…";
        try {
          const check = await request("./syncGroomingFeed", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" },
            body: JSON.stringify({ id: source.id }),
          });
          feedStatus.textContent =
            check.events + " events checked · " + check.changed + " new or revised · " + dtFull.format(new Date(check.retrievedAt));
          if (state.reportView === "grooming") void loadReports();
        } catch (error) {
          feedStatus.textContent = error.message;
        } finally {
          sync.disabled = false;
        }
      });
      row.append(details, sync);
      list.append(row);
    }
  } catch (error) {
    feedStatus.textContent = error.message;
  }
}

export function bindSportsFeeds() {
  get("sports-feeds-open").addEventListener("click", () => void openFeeds());

  get("sports-feeds-close").addEventListener("click", () => feedDialog.close());
}
