const refresh = document.querySelector("#capture-refresh");
const status = document.querySelector("#capture-status");
const runs = document.querySelector("#capture-runs");
const sources = document.querySelector("#capture-sources");
const sourcesPanel = document.querySelector("#capture-sources-panel");

const timestamp = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const labels = {
  queued: "Queued",
  running: "Running",
  submitted: "Awaiting review",
  pending: "Awaiting review",
  review: "Awaiting review",
  awaiting_review: "Awaiting review",
  "awaiting-review": "Awaiting review",
  approved: "Approved",
  saved: "Saved",
  accepted: "Accepted",
  complete: "Complete",
  succeeded: "Saved",
  failed: "Failed",
  rejected: "Rejected",
  expired: "Expired",
  cancelled: "Cancelled",
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function utc(value) {
  const time = typeof value === "string" && value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? timestamp.format(time) + " UTC" : "Unavailable";
}

function value(number, units) {
  return Number.isFinite(number) ? `${number}${units}` : "—";
}

function httpsLink(input) {
  if (typeof input !== "string") return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const link = element("a", url.hostname);
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  } catch {
    return null;
  }
}

function forecast(rows, daily = false) {
  const details = element("details", undefined, "reading-details");
  details.append(element("summary", `${rows.length} forecast ${daily ? "day" : "period"}${rows.length === 1 ? "" : "s"}`));
  const wrap = element("div", undefined, "table-wrap");
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", "Captured forecast periods");
  const table = element("table");
  table.append(element("caption", daily ? "Captured forecast · Published dates" : "Captured forecast · UTC"));
  const header = table.createTHead().insertRow();
  for (const label of daily
    ? ["Date", "Low", "High", "Precip. chance", "Wind", "Forecast"]
    : ["Valid at", "Temp.", "Precip. chance", "Wind", "Forecast"]) {
    const cell = element("th", label);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    const asF = (number) => (Number.isFinite(number) ? Math.round(number * 1.8 + 32) + " °F" : "—");
    for (const field of daily
      ? [
          row.date,
          asF(row.lowC),
          asF(row.highC),
          value(row.precipitationProbabilityPct, "%"),
          value(Number.isFinite(row.windSpeedKmh) ? Math.round(row.windSpeedKmh / 1.609344) : null, " mph"),
          row.condition || "—",
        ]
      : [
          utc(row.validAt),
          value(row.temperatureC, " °C"),
          value(row.rainProbabilityPct, "%"),
          value(row.windKmh, " km/h"),
          row.summary || "—",
        ]) {
      tr.append(element("td", field));
    }
  }
  wrap.append(table);
  details.append(wrap);
  return details;
}

function sourceMode(kind, mode, policy) {
  return [kind === "webcam" ? "Webcam" : "Published forecast", mode === "browser" ? "Page capture" : "Automated", policy]
    .filter(Boolean)
    .join(" · ");
}

function showSources(configured) {
  sourcesPanel.hidden = !Array.isArray(configured);
  if (sourcesPanel.hidden) {
    sources.replaceChildren();
    return;
  }
  if (!configured.length) {
    sources.replaceChildren(element("li", "No sources configured."));
    return;
  }
  sources.replaceChildren(
    ...configured.map((source) => {
      const row = element("li");
      row.append(
        element("strong", source.label || source.id),
        element("small", sourceMode(source.kind, source.mode, source.policy), "muted"),
      );
      return row;
    }),
  );
}

function runCard(run) {
  const card = element("article", undefined, "record-group");
  const state = Object.hasOwn(labels, run.state) ? labels[run.state] : run.state || "Status unavailable";
  card.append(element("h3", `${run.sourceLabel || run.sourceId} · ${state}`));
  card.append(element("p", sourceMode(run.kind, run.mode, run.policy), "muted"));
  const when = [`Requested ${utc(run.requestedAt)}`];
  if (run.observedAt) when.push(`Captured ${utc(run.observedAt)}`);
  card.append(element("p", when.join(" · "), "muted"));
  const link = httpsLink(run.url);
  if (link) {
    const provenance = element("p", "Source: ", "muted");
    provenance.append(link);
    card.append(provenance);
  }
  if (run.state === "review") {
    card.append(element("p", "Not saved to the archive. Review with the owner capture command.", "muted"));
  }
  if (run.message) card.append(element("p", run.message));
  if (Array.isArray(run.daily) && run.daily.length) card.append(forecast(run.daily, true));
  if (Array.isArray(run.rows) && run.rows.length) card.append(forecast(run.rows));
  if (typeof run.webcamImageId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(run.webcamImageId)) {
    const details = element("details", undefined, "reading-details");
    details.append(element("summary", "Captured webcam image"));
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector("img")) return;
      const figure = element("figure", undefined, "record-raster");
      const image = element("img");
      image.alt = `Archived image from ${run.sourceLabel || run.sourceId}`;
      image.src = "./webcamImage/" + encodeURIComponent(run.webcamImageId);
      image.addEventListener("error", () => figure.replaceChildren(element("p", "Image unavailable.")), { once: true });
      figure.append(image);
      details.append(figure);
    });
    card.append(details);
  }
  return card;
}

async function loadStatus() {
  refresh.disabled = true;
  status.textContent = "Loading runs…";
  try {
    const response = await fetch("./agentCaptureStatus", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if ([403, 404].includes(response.status)) {
      runs.replaceChildren();
      showSources();
      status.textContent = "Source capture status is unavailable on this instance. Open the local archive to view captures.";
      return;
    }
    if (!response.ok) throw new Error("Request failed");
    const data = await response.json();
    if (!Array.isArray(data.runs)) throw new Error("Invalid status response");
    runs.replaceChildren(...data.runs.map(runCard));
    showSources(data.sources);
    status.textContent = data.runs.length
      ? `Showing ${data.runs.length} recent run${data.runs.length === 1 ? "" : "s"}.`
      : "No capture runs recorded yet.";
  } catch {
    status.textContent = "Couldn’t load current capture status. Try refreshing.";
  } finally {
    refresh.disabled = false;
  }
}

refresh.addEventListener("click", () => void loadStatus());
void loadStatus();

const sourceHandoff = new URLSearchParams(location.hash.slice(1)).get("sourceUrl");
if (sourceHandoff) {
  try {
    const u = new URL(sourceHandoff);
    if (u.protocol === "https:" && !u.username && !u.password) {
      document.getElementById("capture-source-url").textContent = u.href;
      document.getElementById("capture-source-handoff").hidden = false;
      document.getElementById("capture-prepare-source").addEventListener("click", (event) => {
        const control = event.currentTarget,
          status = document.getElementById("capture-handoff-status");
        if (control.dataset.confirm !== "yes") {
          control.dataset.confirm = "yes";
          control.textContent = "I have approval · download recipe";
          status.textContent = "Only continue if the publisher permits this collection and archiving.";
          return;
        }
        const suffix = [...u.href].reduce((state, char) => Math.imul(state ^ char.charCodeAt(0), 16777619), 0x811c9dc5) >>> 0;
        const id =
          (u.hostname
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .slice(0, 30) || "forecast") +
          "-" +
          suffix.toString(16);
        const file = new Blob(
          [
            JSON.stringify(
              [{ id, label: u.hostname, kind: "published-forecast", mode: "browser", policy: "review", origin: u.origin, url: u.href }],
              null,
              2,
            ) + "\n",
          ],
          { type: "application/json" },
        );
        const href = URL.createObjectURL(file),
          link = document.createElement("a");
        link.href = href;
        link.download = "sources.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
        status.textContent =
          "Recipe downloaded. Add the approved browser connector and run npm run sources -- validate sources.json on your host.";
      });
    }
  } catch {
    // A malformed recipe link only means there is nothing to prefill.
  }
  history.replaceState(null, "", location.pathname + location.search);
}
