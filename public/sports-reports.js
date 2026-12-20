/** List and open saved trail reports. */
import { profileFetch } from "./household.js";
import { fitMap } from "./sports-editor.js";
import { button, crowdLabels, crowdSummary, dtFull, dtShort, el, get, state } from "./sports-state.js";

let detailPhoto, photoRequest;
function clearDetailPhoto() {
  photoRequest?.abort();
  photoRequest = undefined;
  if (detailPhoto) URL.revokeObjectURL(detailPhoto);
  detailPhoto = undefined;
}
async function showPhoto(report, image) {
  const request = new AbortController();
  photoRequest = request;
  try {
    const response = await profileFetch("./sportsPhoto/" + encodeURIComponent(report.id), { signal: request.signal, cache: "no-store" });
    if (!response.ok) throw new Error("Photo not available.");
    const photo = await response.blob();
    if (request.signal.aborted || !image.isConnected) return;
    detailPhoto = URL.createObjectURL(photo);
    image.src = detailPhoto;
  } catch {
    if (!request.signal.aborted && image.isConnected) image.replaceWith(el("p", "The saved photo couldn’t be opened.", "muted"));
  }
}
function displayDetail(report) {
  const target = get("sports-report"),
    data = el("article", "", "sports-detail");
  const flags = [report.sport, report.surface, report.status].filter(Boolean);
  data.append(el("h3", report.name), el("p", dtFull.format(new Date(report.occurredAt)), "sports-detail-time muted"));
  const chips = el("div", "", "sports-detail-flags");
  for (const flag of flags) chips.append(el("span", flag));
  for (const [key, value] of Object.entries(report.crowds ?? {})) {
    if (crowdLabels[key]?.[value])
      chips.append(el("span", (key === "trail" ? "Trail: " : "Parking: ") + crowdLabels[key][value], "sports-crowd-chip"));
  }
  if (chips.childElementCount) data.append(chips);
  if (report.sourceLabel) {
    const summary = el(
      "small",
      report.sourceLabel + " · " + report.sourceArea + " · Retrieved " + dtFull.format(new Date(report.retrievedAt)),
      "muted",
    );
    if (report.sourceUrl) {
      const link = el("a", "Source report ↗");
      link.href = report.sourceUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      data.append(summary, el("br"), link);
    } else data.append(summary);
  }
  if (report.notes) data.append(el("p", report.notes));
  if (report.metrics?.length) {
    const list = el("dl", "", "sports-detail-metrics");
    for (const item of report.metrics) {
      const tile = el("div");
      tile.append(el("dt", item.name + ": "), el("dd", item.value + (item.unit ? " " + item.unit : "")));
      list.append(tile);
    }
    data.append(list);
  }
  if (report.point) data.append(el("p", report.point.latitude.toFixed(5) + ", " + report.point.longitude.toFixed(5), "muted"));
  if (report.hasPhoto) {
    const img = el("img");
    img.alt = "Photo attached to " + report.name;
    void showPhoto(report, img);
    data.append(img);
  }
  if (report.segments?.length)
    data.append(
      el(
        "p",
        report.routePointCount +
          " saved track points across " +
          report.segments.length +
          " segment" +
          (report.segments.length === 1 ? "" : "s"),
        "muted",
      ),
    );
  data.append(
    button("Back to reports", () => {
      state.focusedReport = undefined;
      state.detailVersion++;
      fitMap();
      renderReports();
    }),
  );
  target.replaceChildren(data);
}

function renderReports() {
  clearDetailPhoto();
  const status = get("sports-status"),
    list = get("sports-list");
  if (state.focusedReport) {
    displayDetail(state.focusedReport);
    list.hidden = true;
    return;
  }
  list.hidden = false;
  get("sports-report").replaceChildren();
  list.replaceChildren(
    ...state.reportList.map((report) => {
      const item = el("li"),
        pick = button("", () => void openReport(report.id));
      pick.append(
        el("strong", report.name),
        el(
          "small",
          [
            dtShort.format(new Date(report.occurredAt)),
            report.sport,
            report.status ?? report.surface,
            crowdSummary(report.crowds),
            report.sourceLabel ?? (report.routePointCount ? "GPX route" : null),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
      item.append(pick);
      return item;
    }),
  );
  if (!state.reportList.length && !status.textContent)
    status.textContent =
      state.reportView === "grooming" ? "No grooming reports in this date range." : "No trail reports in this date range.";
}

export async function request(url, options) {
  const res = await profileFetch(url, options);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error("This report couldn’t be read. Check that the local archive is enabled.");
  }
  if (!res.ok) throw new Error(data.error ?? "Couldn’t complete that request.");
  return data;
}

export async function loadReports() {
  const version = ++state.requestVersion;
  state.detailVersion++;
  get("sports-feeds-open").hidden = state.reportView !== "grooming";
  state.focusedReport = undefined;
  state.reportList = [];
  fitMap();
  renderReports();
  const status = get("sports-status");
  status.textContent = "Loading reports…";
  const q = new URLSearchParams({ kind: state.reportView });
  if (state.period) q.set("from", new Date(Date.now() - state.period * 86_400_000).toISOString());
  try {
    const result = await request("./sportsReports?" + q);
    let sourced = { reports: [], truncated: false },
      feedIssue = "";
    if (state.reportView === "grooming" && version === state.requestVersion) {
      const query = new URLSearchParams(q);
      query.delete("kind");
      try {
        sourced = await request("./groomingFeedReports?" + query);
      } catch {
        feedIssue = "Feed history unavailable. Your reports still show below.";
      }
    }
    if (version !== state.requestVersion) return;
    state.reportList = [...result.reports, ...sourced.reports].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 100);
    status.textContent =
      feedIssue ||
      (result.truncated || sourced.truncated || result.reports.length + sourced.reports.length > 100
        ? "Showing the latest 100 reports."
        : "");
    fitMap();
    renderReports();
  } catch (error) {
    if (version === state.requestVersion) status.textContent = error.message;
  }
}

export async function openReport(id) {
  const version = ++state.detailVersion;
  try {
    const feed = state.reportList.find((item) => item.id === id)?.sourceId;
    const report = await request((feed ? "./groomingFeedReport/" : "./sportsReport/") + encodeURIComponent(id));
    if (version !== state.detailVersion) return;
    get("sports-status").textContent = "";
    state.focusedReport = report;
    fitMap();
    renderReports();
  } catch (error) {
    if (version === state.detailVersion) get("sports-status").textContent = error.message;
  }
}
