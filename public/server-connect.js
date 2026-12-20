/** Optional server discovery and connection. The site stays fully usable with no server. */
import { scanQr } from "./server-qr-scan.js";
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
async function tunnelServer() {
  try {
    const response = await fetch(new URL("./tunnel.json", document.baseURI), { cache: "no-store", signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data?.server !== "string" || !data.server) return null;
    const url = new URL(data.server);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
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
  const target = new URL("browser-weather-sync", document.baseURI);
  target.hash = parts.hash;
  location.href = target.href;
}
function pairSyncUrl(server) {
  const target = new URL("browser-weather-sync", document.baseURI);
  target.hash = new URLSearchParams({ server, pair: "otp", mode: "both", kind: "weather" }).toString();
  return target.href;
}
async function pairingId(server, value) {
  const bytes = new TextEncoder().encode(server + "\0" + value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function rememberPairing(server, value) {
  const id = await pairingId(server, value);
  try {
    const list = JSON.parse(localStorage.getItem("regardless.tunnel.paired.v1") ?? "[]");
    const next = [...new Set([...(Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []), id])].slice(-24);
    localStorage.setItem("regardless.tunnel.paired.v1", JSON.stringify(next));
  } catch {
    /* Pairing still works for this page load. */
  }
}
async function pairWithOtp(server, raw) {
  const otp = raw.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(otp)) throw new Error("Enter the 6-digit code from Google Authenticator.");
  const response = await fetch(server.replace(/\/$/, "") + "/tunnelPair", {
    method: "POST",
    mode: "cors",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ otp }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => null);
  const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : "Pairing failed.";
  if (!response.ok) throw new Error(message);
  const issued = data && typeof data === "object" && "token" in data && typeof data.token === "string" ? data.token : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(issued)) throw new Error("The server did not return a valid access token.");
  await rememberPairing(server, issued);
  return issued;
}
function buildPanel(panel) {
  const style = document.createElement("style");
  style.textContent = `
    .server-panel { position: fixed; inset: auto 1rem 1rem 1rem; z-index: 10000; max-width: 28rem; margin-left: auto;
      background: var(--theme-paper, var(--home-surface, #f9fcf7)); color: var(--theme-dark, var(--home-text, #193e37));
      border: 1px solid var(--theme-line, var(--home-border, #abc7b2)); border-radius: 1rem; padding: 1rem 1.1rem;
      box-shadow: 0 12px 38px rgba(4, 12, 22, .45); font: 15px/1.45 inherit; }
    .server-panel[hidden] { display: none; }
    .server-panel h2 { margin: 0 0 .35rem; font-size: 1.05rem; font-weight: 600; letter-spacing: -.02em; }
    .server-panel p { margin: .35rem 0; color: var(--home-muted, color-mix(in srgb, var(--theme-dark, #193e37) 70%, transparent)); }
    .server-panel ul { list-style: none; padding: 0; margin: .5rem 0; display: grid; gap: .35rem; }
    .server-panel li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem; align-items: center; }
    .server-panel li span { overflow-wrap: anywhere; }
    .server-pair { display: flex; flex: 1 1 13rem; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: .35rem; }
    .server-panel .server-pair input { flex: 1 1 8rem; min-width: 0; width: 9.5rem; }
    .server-panel input { width: 100%; box-sizing: border-box; padding: .55rem .65rem; color: var(--theme-dark, var(--home-text, #193e37));
      background: color-mix(in srgb, var(--theme-paper, var(--home-surface, #f9fcf7)) 90%, var(--theme-dark, var(--home-text, #193e37)));
      border: 1px solid var(--theme-line, var(--home-border, #abc7b2)); border-radius: .6rem; font: inherit; }
    .server-panel input::placeholder { color: var(--home-muted, color-mix(in srgb, var(--theme-dark, #193e37) 60%, transparent)); opacity: .9; }
    .server-panel button { padding: .45rem .75rem; border: 1px solid transparent; background: var(--theme-dark, #b8e8ff); color: var(--theme-paper, #102033);
      border-radius: .6rem; cursor: pointer; font: inherit; }
    .server-panel button.secondary { background: transparent; color: var(--theme-dark, var(--home-text, #193e37));
      border-color: var(--theme-line, var(--home-border, #abc7b2)); }
    .server-panel button:hover, .server-fab:hover { filter: brightness(1.08); }
    .server-panel button:focus-visible, .server-fab:focus-visible { outline: 2px solid var(--theme-accent, #b8e8ff); outline-offset: 2px; }
    .server-panel-head { display: flex; justify-content: space-between; align-items: center; gap: .5rem; }
    .server-panel-head h2 { margin: 0; }
    .server-panel-head button { padding: .2rem .5rem; background: transparent; color: var(--home-muted, color-mix(in srgb, var(--theme-dark, #193e37) 70%, transparent)); border-color: transparent; }
    .server-fab { position: fixed; right: .75rem; bottom: .75rem; z-index: 9999; width: 2.75rem; height: 2.75rem;
      display: grid; place-items: center; border-radius: 50%; border: 1px solid var(--theme-line, var(--home-border, #abc7b2));
      background: var(--theme-paper, var(--home-surface, #f9fcf7)); color: var(--theme-dark, #b8e8ff);
      box-shadow: 0 6px 20px rgba(4, 12, 22, .4); font: 18px system-ui, sans-serif; cursor: pointer; }
    .server-fab[hidden] { display: none; }
    .server-panel-row { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .45rem; }
    .server-camera-dialog { background: var(--theme-paper, var(--home-surface, #f9fcf7)); color: var(--theme-dark, var(--home-text, #193e37));
      border: 1px solid var(--theme-line, var(--home-border, #abc7b2)); border-radius: 1rem; padding: 1rem; width: min(92vw, 26rem);
      box-shadow: 0 16px 45px rgba(4, 12, 22, .55); font: 15px/1.45 inherit; }
    .server-camera-dialog::backdrop { background: rgba(4, 12, 22, .78); }
    .server-camera-dialog h2 { margin: 0 0 .4rem; font-size: 1.05rem; }
    .server-camera-dialog p { margin: .4rem 0; color: var(--home-muted, color-mix(in srgb, var(--theme-dark, #193e37) 70%, transparent)); }
    .server-camera-dialog video { display: block; width: 100%; max-height: 60vh; border-radius: .65rem;
      background: var(--theme-dark, #0a1520); border: 1px solid var(--theme-line, var(--home-border, #abc7b2)); object-fit: cover; }
    .server-camera-dialog button { margin-top: .6rem; padding: .45rem .8rem; border-radius: .6rem; cursor: pointer;
      border: 1px solid var(--theme-line, var(--home-border, #abc7b2)); background: transparent;
      color: var(--theme-dark, var(--home-text, #193e37)); font: inherit; }
    .server-camera-dialog button:focus-visible { outline: 2px solid var(--theme-accent, #b8e8ff); outline-offset: 2px; }
  `;
  document.head.append(style);
  document.body.append(panel);
}
function tunnelNameOrigin(raw) {
  let text = raw.trim();
  if (!text || /\s/.test(text) || text.length > 200) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
function mount() {
  if (typeof document === "undefined" || document.querySelector(".server-panel")) return;
  const panel = document.createElement("section");
  panel.className = "server-panel";
  panel.id = "server-connection-panel";
  panel.setAttribute("aria-label", "Connect to a Regardless server");
  panel.hidden = true;
  const head = document.createElement("div");
  head.className = "server-panel-head";
  const title = document.createElement("h2");
  title.textContent = "Connect to a server";
  const minimize = document.createElement("button");
  minimize.type = "button";
  minimize.setAttribute("aria-label", "Minimize server panel");
  minimize.textContent = "–";
  head.append(title, minimize);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = "Checking for online servers…";
  const list = document.createElement("ul");
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Paste a connection link";
  input.setAttribute("aria-label", "Connection link");
  input.autocomplete = "off";
  const tunnelInput = document.createElement("input");
  tunnelInput.type = "text";
  tunnelInput.placeholder = "Tunnel name, e.g. weather.example.com";
  tunnelInput.setAttribute("aria-label", "Tunnel name or URL");
  tunnelInput.autocomplete = "off";
  tunnelInput.style.marginTop = ".5rem";
  const byName = document.createElement("button");
  byName.type = "button";
  byName.className = "secondary";
  byName.textContent = "Connect by tunnel name";
  byName.style.marginTop = ".35rem";
  const connect = document.createElement("button");
  connect.type = "button";
  connect.textContent = "Connect";
  const camera = document.createElement("button");
  camera.type = "button";
  camera.className = "secondary";
  camera.textContent = "Scan QR with camera";
  camera.setAttribute("aria-label", "Scan a server connection QR code with the camera");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "secondary";
  dismiss.textContent = "Use without a server";
  let fab;
  function showPanel(open) {
    panel.hidden = !open;
    if (fab) {
      fab.hidden = open;
      fab.setAttribute("aria-expanded", String(open));
    }
  }
  // Closing the panel never removes the floating button, so it can be reopened later.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) showPanel(false);
  });
  minimize.onclick = () => showPanel(false);
  dismiss.onclick = () => {
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* Keep the page usable without storage. */
    }
    showPanel(false);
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
  function useScanned(raw) {
    const parts = linkParts(raw);
    if (parts) {
      saveServer(parts.server);
      goToSync(parts);
      return null;
    }
    const server = tunnelNameOrigin(raw);
    if (!server) return "That QR code is not a Regardless connection link or tunnel name.";
    saveServer(server);
    location.href = pairSyncUrl(server);
    return null;
  }
  camera.onclick = () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      status.textContent = "Camera scanning needs HTTPS and a browser with camera support. Paste the link instead.";
      return;
    }
    void scanQr(useScanned);
  };
  byName.onclick = () => {
    const server = tunnelNameOrigin(tunnelInput.value);
    if (!server) {
      status.textContent = "Enter a tunnel hostname like weather.example.com, or its HTTPS URL.";
      return;
    }
    saveServer(server);
    location.href = pairSyncUrl(server);
  };
  const connectRow = document.createElement("div");
  connectRow.className = "server-panel-row";
  connectRow.append(connect, camera);
  const actions = document.createElement("p");
  actions.append(dismiss);
  panel.append(head, status, list, input, connectRow, tunnelInput, byName, actions);
  buildPanel(panel);
  fab = document.createElement("button");
  fab.type = "button";
  fab.className = "server-fab";
  fab.title = "Connect to a server";
  fab.setAttribute("aria-label", "Connect to a server");
  fab.setAttribute("aria-controls", panel.id);
  fab.setAttribute("aria-expanded", "false");
  fab.textContent = "⇄";
  fab.hidden = true;
  fab.onclick = () => showPanel(true);
  document.body.append(fab);

  const direct = linkParts(location.href);
  if (direct && !/browser-weather-sync$/i.test(location.pathname)) {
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
  showPanel(!seen);
  const candidates = new Set(readServers());
  if (loopback) {
    candidates.add("http://127.0.0.1:3000");
    if (location.protocol === "http:" || location.protocol === "https:") candidates.add(location.origin);
  }
  void (async () => {
    const known = await tunnelServer();
    if (known) candidates.add(known);
    if (!candidates.size) {
      status.textContent = "No saved servers. Paste a connection link from your host.";
      return;
    }
    const results = await Promise.all([...candidates].map(async (origin) => ({ origin, ok: await online(origin) })));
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
      const form = document.createElement("form");
      form.className = "server-pair";
      const otp = document.createElement("input");
      otp.type = "text";
      otp.inputMode = "numeric";
      otp.autocomplete = "one-time-code";
      otp.maxLength = 7;
      otp.required = true;
      otp.placeholder = "Authenticator code";
      otp.setAttribute("aria-label", "Google Authenticator code for " + origin);
      const use = document.createElement("button");
      use.type = "submit";
      use.textContent = "Pair and sync";
      form.onsubmit = (event) => {
        event.preventDefault();
        otp.disabled = true;
        use.disabled = true;
        status.textContent = "Pairing with " + origin + "…";
        void (async () => {
          try {
            const issued = await pairWithOtp(origin, otp.value);
            saveServer(origin);
            const target = new URL("browser-weather-sync", document.baseURI);
            target.hash = new URLSearchParams({
              server: origin,
              token: issued,
              access: "access",
              mode: "both",
              kind: "weather",
            }).toString();
            location.href = target.href;
          } catch (error) {
            status.textContent = error instanceof Error ? error.message : "Could not reach the server to pair.";
            otp.disabled = false;
            use.disabled = false;
            otp.focus();
          }
        })();
      };
      form.append(otp, use);
      item.append(label, form);
      list.append(item);
    }
  })();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
else mount();
