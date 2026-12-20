/** Optional server discovery and connection. The site stays fully usable with no server. */
const serversKey = "regardless.servers.v1";
const seenKey = "regardless.connection.seen.v1";
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

function readServers() {
  try {
    const list = JSON.parse(localStorage.getItem(serversKey) ?? "[]");
    return Array.isArray(list) ? list.filter((value) => typeof value === "string") : [];
  } catch {
    return [];
  }
}
function saveServer(origin) {
  try {
    const list = [...new Set([origin, ...readServers()])].slice(0, 12);
    localStorage.setItem(serversKey, JSON.stringify(list));
  } catch {
    // A private browser can deny storage; the current connection still works.
  }
}
function linkParts(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const data = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.search);
  const server = data.get("server") ?? data.get("host");
  const token = data.get("token");
  if (!server || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const origin = new URL(server).origin;
    if (!["http:", "https:"].includes(new URL(origin).protocol)) return null;
    if (new URL(origin).protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)) return null;
    const copy = new URLSearchParams();
    for (const [key, value] of data) copy.set(key, value);
    return { server: origin, token, access: data.get("access") ?? "access", hash: "#" + copy.toString() };
  } catch {
    return null;
  }
}
async function online(origin) {
  try {
    const response = await fetch(origin.replace(/\/$/, "") + "/connectionStatus", {
      mode: "cors",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data?.service === "regardless";
  } catch {
    return false;
  }
}
function goToSync(parts) {
  const target = new URL("browser-weather-sync.html", document.baseURI);
  target.hash = parts.hash;
  location.href = target.href;
}
function buildPanel(panel, status, list, input, connect) {
  const style = document.createElement("style");
  style.textContent = `
    .server-panel { position: fixed; inset: auto 1rem 1rem 1rem; z-index: 10000; max-width: 28rem; margin-left: auto;
      background: #f5f4ef; color: #233125; border: 1px solid #c9d3c6; border-radius: 1rem; padding: 1rem 1.1rem;
      box-shadow: 0 10px 35px rgba(16,30,46,.24); font: 15px/1.45 system-ui, sans-serif; }
    .server-panel[hidden] { display: none; }
    .server-panel h2 { margin: 0 0 .35rem; font-size: 1.05rem; }
    .server-panel p { margin: .35rem 0; }
    .server-panel ul { list-style: none; padding: 0; margin: .5rem 0; display: grid; gap: .35rem; }
    .server-panel li { display: flex; justify-content: space-between; gap: .5rem; align-items: center; }
    .server-panel input { width: 100%; box-sizing: border-box; padding: .55rem; border: 1px solid #a9b8a6; border-radius: .5rem; }
    .server-panel button { padding: .45rem .7rem; border: 1px solid #1e4731; background: #1e4731; color: #fff; border-radius: .5rem; cursor: pointer; }
    .server-panel button.secondary { background: transparent; color: #1e4731; }
  `;
  document.head.append(style);
  panel.append(status, list, input, connect);
  document.body.append(panel);
}
function openPanel(panel) {
  panel.hidden = false;
}
function mount() {
  if (typeof document === "undefined" || document.querySelector(".server-panel")) return;
  const panel = document.createElement("section");
  panel.className = "server-panel";
  panel.setAttribute("aria-label", "Connect to a Regardless server");
  panel.hidden = true;
  const title = document.createElement("h2");
  title.textContent = "Connect to a server (optional)";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = "Checking for online servers…";
  const list = document.createElement("ul");
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Paste a connection link";
  input.setAttribute("aria-label", "Connection link");
  input.autocomplete = "off";
  const connect = document.createElement("button");
  connect.type = "button";
  connect.textContent = "Connect";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "secondary";
  dismiss.textContent = "Use without a server";
  dismiss.onclick = () => {
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* Keep the page usable without storage. */
    }
    panel.hidden = true;
  };
  connect.onclick = () => {
    const parts = linkParts(input.value);
    if (!parts) {
      status.textContent = "That link is missing a server or token.";
      return;
    }
    saveServer(parts.server);
    goToSync(parts);
  };
  const actions = document.createElement("p");
  actions.append(dismiss);
  panel.append(title, actions);
  buildPanel(panel, status, list, input, connect);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.textContent = "Servers";
  toggle.setAttribute("aria-label", "Connect to a Regardless server");
  toggle.style.cssText =
    "position:fixed;right:.75rem;bottom:.75rem;z-index:9999;padding:.35rem .6rem;border-radius:999px;border:1px solid #919f8e;background:#f5f4ef;color:#233125;font:13px system-ui,sans-serif;";
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
  };
  document.body.append(toggle);

  const direct = linkParts(location.href);
  if (direct && !/browser-weather-sync\.html$/i.test(location.pathname)) {
    saveServer(direct.server);
    goToSync(direct);
    return;
  }
  let seen = false;
  try {
    seen = localStorage.getItem(seenKey) === "1";
  } catch {
    /* Show the optional prompt once. */
  }
  if (!seen) openPanel(panel);
  const candidates = new Set(readServers());
  if (loopback) {
    candidates.add("http://127.0.0.1:3000");
    if (location.protocol === "http:" || location.protocol === "https:") candidates.add(location.origin);
  }
  if (!candidates.size) {
    status.textContent = "No saved servers. Paste a connection link from your host.";
    return;
  }
  void Promise.all([...candidates].map(async (origin) => ({ origin, ok: await online(origin) }))).then((results) => {
    const found = results.filter((item) => item.ok).map((item) => item.origin);
    list.replaceChildren();
    if (!found.length) {
      status.textContent = "No online servers found. Paste a connection link, or continue without a server.";
      return;
    }
    status.textContent = "Online servers:";
    for (const origin of found) {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = origin;
      const use = document.createElement("button");
      use.type = "button";
      use.textContent = "Open sync";
      use.onclick = () => {
        saveServer(origin);
        const target = new URL("browser-weather-sync.html", document.baseURI);
        target.hash = new URLSearchParams({ server: origin, mode: "both", kind: "weather" }).toString();
        location.href = target.href;
      };
      item.append(label, use);
      list.append(item);
    }
  });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
else mount();
