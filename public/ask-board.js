/** Viewer for an explicitly paired session. The remote agent controls typed cards, never page code. */
import { profileFetch } from "./household.js";
import { personalTheme } from "./appearance.js";
import { renderAskWeatherStage } from "./ask-weather-stage.js";
import { renderCustomReport } from "./ask-report.js";
import { renderRecordDraft } from "./ask-views.js";
const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (className) n.className = className;
  return n;
};
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
function chart(block) {
  const wrap = el("figure", undefined, "ask-board-block");
  wrap.append(el("figcaption", block.heading));
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 340 106");
  svg.setAttribute("class", "ask-board-series");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", block.heading + " line graph; exact readings follow.");
  const values = block.points.map((p) => p.value),
    min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1;
  const points = block.points.map((p, i) => [12 + (316 * i) / Math.max(1, block.points.length - 1), 92 - ((p.value - min) / span) * 75]);
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", points.map((p) => p.join(",")).join(" "));
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "2.5");
  svg.append(line);
  if (points.length === 1) {
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(points[0][0]));
    dot.setAttribute("cy", String(points[0][1]));
    dot.setAttribute("r", "4");
    dot.setAttribute("fill", "currentColor");
    svg.append(dot);
  }
  const list = el("ul", undefined, "ask-sr");
  for (const p of block.points) list.append(el("li", p.label + ": " + format.format(p.value) + (block.unit ? " " + block.unit : "")));
  const labels = el("p", block.points[0].label + " → " + block.points.at(-1).label, "muted");
  wrap.append(svg, labels, list);
  return wrap;
}
function renderedWeatherBlock(block, index, snapshot, session, signal) {
  const figure = el("figure", undefined, "ask-board-block ask-board-weather-card");
  const heading = el("figcaption", block.heading);
  const status = el("small", "Preparing chart…", "muted");
  figure.append(heading, status);
  const path =
    "./agentBoardComponent/" +
    encodeURIComponent(session.id) +
    "?" +
    new URLSearchParams({ index: String(index), version: String(snapshot.version) });
  void fetch(path, { signal, headers: { "X-Regardless-Board-Key": session.viewerToken, Accept: "image/svg+xml" } })
    .then(async (response) => {
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/svg+xml")) throw new Error("Preview unavailable");
      const file = await response.blob();
      if (signal.aborted) return;
      const image = el("img"),
        objectUrl = URL.createObjectURL(file);
      image.addEventListener(
        "load",
        () => {
          URL.revokeObjectURL(objectUrl);
        },
        { once: true },
      );
      image.addEventListener(
        "error",
        () => {
          URL.revokeObjectURL(objectUrl);
          image.replaceWith(el("small", "Chart unavailable."));
        },
        { once: true },
      );
      signal.addEventListener("abort", () => URL.revokeObjectURL(objectUrl), { once: true });
      image.alt = block.heading + "; values follow.";
      image.src = objectUrl;
      status.replaceWith(image);
    })
    .catch(() => {
      if (!signal.aborted) status.textContent = "Chart unavailable.";
    });
  const data = el("ul", undefined, "ask-sr");
  if (block.type === "forecast-comparison") {
    data.append(el("li", block.target + " · Observed: " + (block.observed ?? "unavailable")));
    for (const row of block.forecasts)
      data.append(el("li", row.label + ": " + (row.value === null ? "unavailable" : row.value + " " + (block.unit ?? ""))));
  } else
    for (const row of block.periods)
      data.append(
        el(
          "li",
          row.label +
            ": " +
            row.condition +
            ", " +
            (row.temperature ?? "temperature unavailable") +
            " " +
            (block.unit ?? "") +
            (row.precipitationProbability == null ? "" : ", " + row.precipitationProbability + "% precipitation chance"),
        ),
      );
  figure.append(data);
  return figure;
}
function viewBlock(block, fetchData) {
  if (block.type === "series") return chart(block);
  if (block.type === "weather") {
    const target = el("div", undefined, "answer-weather");
    renderAskWeatherStage(target, {
      condition: block.condition,
      isDay: block.isDay,
      caption: block.heading,
      detail: block.detail ?? "Illustration · selected by your agent",
    });
    return target;
  }
  if (block.type === "report") {
    const target = el("section"),
      id = crypto.randomUUID();
    renderCustomReport(target, block.spec, {
      onSave: (values) => fetchData("saveCustomReport", undefined, { id, spec: block.spec, values }),
    });
    return target;
  }
  const item = el("section", undefined, "ask-board-block");
  item.append(el("h3", block.heading));
  if (block.type === "text") item.append(el("p", block.text));
  if (block.type === "metrics") {
    const list = el("div", undefined, "voice-stat-grid");
    for (const m of block.items) {
      const row = el("div");
      row.append(el("small", m.label), el("strong", format.format(m.value) + (m.unit ? " " + m.unit : "")));
      list.append(row);
    }
    item.append(list);
  }
  if (block.type === "list") {
    const list = el("ul", undefined, "ask-board-list");
    for (const m of block.items) {
      const row = el("li");
      row.append(el("strong", m.title));
      if (m.detail) row.append(el("span", m.detail, "muted"));
      list.append(row);
    }
    item.append(list);
  }
  return item;
}
export function bindAgentBoard({ fetchData, onDisplay, onDisconnect, onHomeChange }) {
  let session,
    stream,
    preview,
    last = 0,
    homeRevision = 0,
    starting = false;
  const target = $("ask-board-result"),
    sheet = $("ask-board-sheet"),
    status = $("ask-board-status");
  const post = (path, body, key) =>
    profileFetch("./" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Regardless-Local": "1", ...(key ? { "X-Regardless-Board-Key": key } : {}) },
      body: JSON.stringify(body),
    }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Agent session unavailable.");
      return data;
    });
  function show(snapshot) {
    if (snapshot.id !== session?.id) return;
    if (Number.isSafeInteger(snapshot.homeRevision) && snapshot.homeRevision > homeRevision) {
      homeRevision = snapshot.homeRevision;
      onHomeChange?.();
    }
    if (snapshot.version <= last) return;
    last = snapshot.version;
    const display = snapshot.display;
    if (!display && !snapshot.draft) return;
    const header = el("div");
    header.append(el("p", "LOCAL AGENT · LIVE", "eyebrow"), el("h2", display?.title ?? "Weather record draft"));
    if (display?.summary) header.append(el("p", display.summary));
    preview?.abort();
    preview = new AbortController();
    target.replaceChildren(
      header,
      ...(display?.blocks ?? []).map((block, index) =>
        block.type === "forecast-comparison" || block.type === "condition-timeline"
          ? renderedWeatherBlock(block, index, snapshot, session, preview.signal)
          : viewBlock(block, fetchData),
      ),
    );
    if (snapshot.draft) {
      target.append(el("p", "Review this agent draft before saving.", "muted"));
      renderRecordDraft(snapshot.draft, target, fetchData);
    }
    target.hidden = false;
    onDisplay?.(snapshot);
  }
  async function watch(board) {
    const ctrl = new AbortController();
    stream = ctrl;
    try {
      const response = await fetch("./agentBoardStream/" + encodeURIComponent(board.id), {
        headers: { "X-Regardless-Board-Key": board.viewerToken, Accept: "text/event-stream" },
        signal: ctrl.signal,
      });
      if (!response.ok || !response.body) throw new Error("The board stream couldn’t connect.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 180000) throw new Error("Agent response exceeded the view limit.");
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith("data: ")) show(JSON.parse(frame.slice(6)));
        }
      }
      if (session === board) reset("This private session ended.");
    } catch (error) {
      if (!ctrl.signal.aborted && session === board) reset(error.message);
    }
  }
  function reset(message) {
    stream?.abort();
    preview?.abort();
    stream = undefined;
    session = undefined;
    last = 0;
    homeRevision = 0;
    $("ask-board-active").hidden = true;
    $("ask-board-start").hidden = false;
    $("ask-board-command").textContent = "";
    status.textContent = message;
    $("ask-board-open").textContent = "Connect an agent";
    onDisconnect?.();
  }
  $("ask-board-open").addEventListener("click", () => sheet.showModal());
  $("ask-board-start").addEventListener("click", async () => {
    if (starting) return;
    starting = true;
    try {
      const result = await post("agentBoardStart", { theme: await personalTheme() });
      session = result;
      last = 0;
      homeRevision = 0;
      $("ask-board-command").textContent = [
        "Regardless agent session (15 minutes)",
        "Base: " + location.origin,
        "Board ID: " + result.id,
        "Header X-Regardless-Board-Key: " + result.agentToken,
        "Access is limited to the selected household profile. Send X-Regardless-Board-ID and key for MCP.",
        "GET /agentCapabilities with X-Regardless-Board-ID and key.",
        "POST /agentTool with {boardId, tool, input} and key.",
        "POST /agentVisual with {boardId, visual}; visual.theme can override the browser default.",
        "POST /agentBoardPublish with {id, display} and key for live cards.",
        "Use get_home_layout and update_home_layout to edit this profile’s saved Home; use upload_home_asset for small artwork.",
        "For POSTs also add Content-Type: application/json and X-Regardless-Local: 1.",
      ].join("\n");
      $("ask-board-active").hidden = false;
      $("ask-board-start").hidden = true;
      $("ask-board-open").textContent = "Agent connected";
      status.textContent = "";
      void watch(result);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      starting = false;
    }
  });
  $("ask-board-close").addEventListener("click", async () => {
    const previous = session;
    reset("Agent disconnected.");
    if (previous)
      try {
        await post("agentBoardEnd", { id: previous.id }, previous.viewerToken);
      } catch {
        status.textContent = "Connection closed here. The server key expires automatically.";
      }
  });
  async function showDefinitions() {
    const host = $("ask-board-definition-list");
    host.replaceChildren();
    try {
      const data = await fetchData("agentDefinitions");
      if (!data.length) {
        status.textContent = "No registered views or analyses yet.";
        return;
      }
      for (const entry of data) {
        const row = el("li"),
          description = el("p", entry.description ?? "");
        row.append(el("strong", entry.name + " · " + entry.kind), description);
        if (!entry.approvedAt) {
          if (entry.kind === "analysis")
            row.append(
              el(
                "span",
                "Reads " +
                  entry.tool.replaceAll("_", " ") +
                  (entry.params.length ? " · " + entry.params.map((param) => param.name).join(", ") : ""),
                "muted",
              ),
            );
          else row.append(el("span", "Shows " + entry.display.blocks.map((block) => block.heading).join(", "), "muted"));
          const approve = el("button", "Approve this definition", "secondary");
          approve.type = "button";
          approve.addEventListener("click", async () => {
            approve.disabled = true;
            try {
              await fetchData("approveAgentDefinition", undefined, { id: entry.id });
              await showDefinitions();
            } catch (error) {
              status.textContent = error.message;
              approve.disabled = false;
            }
          });
          row.append(approve);
        } else row.append(el("small", "Approved", "muted"));
        host.append(row);
      }
    } catch (error) {
      status.textContent = error.message;
    }
  }
  $("ask-board-definitions").addEventListener("click", () => void showDefinitions());
  $("ask-board-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("ask-board-command").textContent);
      status.textContent = "Agent setup copied.";
    } catch {
      status.textContent = "Select the setup text and copy it.";
    }
  });
  window.addEventListener("pagehide", () => {
    const previous = session;
    stream?.abort();
    preview?.abort();
    if (previous)
      void fetch("./agentBoardEnd", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", "X-Regardless-Local": "1", "X-Regardless-Board-Key": previous.viewerToken },
        body: JSON.stringify({ id: previous.id }),
      }).catch(() => {});
  });
  let queue = Promise.resolve();
  return {
    setTheme(theme) {
      const current = session;
      const pending = queue
        .catch(() => {})
        .then(async () => {
          if (current && session === current) await post("agentBoardTheme", { id: current.id, theme }, current.viewerToken);
        });
      queue = pending;
      return pending;
    },
  };
}
