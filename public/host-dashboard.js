const $ = (id) => document.getElementById(id);
const refresh = $("refresh");
const number = new Intl.NumberFormat();
const clock = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const labels = {
  search: "Searched records",
  record: "Recorded data",
  render: "Rendered view",
  "publish-board": "Published board",
  "review-weather": "Reviewed weather",
  "pair-agent": "Paired agent",
  "unpair-agent": "Unpaired agent",
  "inspect-repo": "Inspected repo",
  "edit-branch": "Edited branch",
  "draft-pr": "Drafted PR",
  "review-release": "Reviewed release",
  "approve-release": "Approved release",
  "reject-release": "Rejected release",
  "publish-release": "Published release",
  other: "Other action",
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function time(stamp) {
  const point = new Date(stamp);
  const node = element("time", clock.format(point), "meta");
  node.dateTime = point.toISOString();
  return node;
}
function list(id, items, empty) {
  $(id).replaceChildren(...(items.length ? items : [element("li", empty, "empty")]));
}
const count = (value) => number.format(value);
function render(data) {
  const { traffic, agents, recentActions, asOf } = data;
  $("traffic-window").textContent = "Last " + traffic.windowMinutes + " min";
  $("agent-window").textContent = "Last " + agents.windowMinutes + " min";
  $("request-count").textContent = count(traffic.requests);
  $("client-errors").textContent = count(traffic.clientErrors);
  $("server-errors").textContent = count(traffic.serverErrors);
  $("average-duration").textContent = traffic.averageDurationMs === null ? "·" : count(traffic.averageDurationMs) + " ms";
  const maximum = Math.max(1, ...traffic.routes.map((route) => route.requests));
  list(
    "routes",
    traffic.routes.map((group) => {
      const row = element("li"),
        meter = element("meter");
      meter.value = group.requests;
      meter.max = maximum;
      meter.setAttribute("aria-hidden", "true");
      const errors = group.clientErrors + group.serverErrors;
      row.append(
        element("span", group.route, "label"),
        meter,
        element("span", count(group.requests) + (errors ? " · " + count(errors) + " errors" : ""), "meta detail"),
      );
      return row;
    }),
    "No requests in this window.",
  );
  list(
    "agents",
    agents.active.map((agent) => {
      const row = element("li"),
        meta = element("span", count(agent.requests) + (agent.requests === 1 ? " request · " : " requests · "), "detail meta");
      meta.append(time(agent.lastSeen));
      row.append(element("span", agent.id, "label"), meta);
      return row;
    }),
    "No recent agent traffic.",
  );
  list(
    "actions",
    recentActions.map((action) => {
      const row = element("li"),
        name = element("span", undefined, "label"),
        meta = element("span", undefined, "detail meta");
      name.append(document.createTextNode(labels[action.action] ?? labels.other), element("span", " · " + action.agentId, "meta"));
      meta.append(document.createTextNode(action.state + " · "), time(action.at));
      row.append(name, meta);
      return row;
    }),
    "No agent actions recorded.",
  );
  $("status").replaceChildren(document.createTextNode("Snapshot at "), time(asOf));
  $("dashboard").hidden = false;
}
async function load() {
  refresh.disabled = true;
  $("status").textContent = "Refreshing activity…";
  try {
    const response = await fetch("./api/admin/host-monitor", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (response.status === 401 || response.status === 403) {
      $("dashboard").hidden = true;
      const link = element("a", "Open AI tools");
      link.href = "./ai-tools.html";
      $("status").replaceChildren(document.createTextNode("Host sign-in required. "), link);
      return;
    }
    if (!response.ok) throw new Error();
    render(await response.json());
  } catch {
    $("status").textContent = $("dashboard").hidden
      ? "Activity couldn’t be loaded. Try refreshing."
      : "Refresh failed. The previous snapshot is still shown.";
  } finally {
    refresh.disabled = false;
  }
}
refresh.addEventListener("click", load);
void load();
