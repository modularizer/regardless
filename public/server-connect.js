/** Optional server discovery and connection. The site stays fully usable with no server. */
import { scanQr } from "./server-qr-scan.js";
const serversKey = "regardless.servers.v1";
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
  location.hostname,
);

function readServers() {
  try {
    const list = JSON.parse(localStorage.getItem(serversKey) ?? "[]");
    return Array.isArray(list)
      ? list.filter((value) => typeof value === "string")
      : [];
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
  const data = new URLSearchParams(
    url.hash.startsWith("#") ? url.hash.slice(1) : url.search,
  );
  const server = data.get("server") ?? data.get("host");
  const token = data.get("token");
  if (!server || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const origin = new URL(server).origin;
    if (!["http:", "https:"].includes(new URL(origin).protocol)) return null;
    if (
      new URL(origin).protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)
    )
      return null;
    const copy = new URLSearchParams();
    for (const [key, value] of data) copy.set(key, value);
    return {
      server: origin,
      token,
      access: data.get("access") ?? "access",
      hash: "#" + copy.toString(),
    };
  } catch {
    return null;
  }
}
async function tunnelServer() {
  try {
    const response = await fetch(new URL("./tunnel.json", document.baseURI), {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data?.server !== "string" || !data.server) return null;
    const url = new URL(data.server);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (
      url.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
async function online(origin) {
  try {
    const response = await fetch(
      origin.replace(/\/$/, "") + "/connectionStatus",
      {
        mode: "cors",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(1500),
      },
    );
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
  target.hash = new URLSearchParams({
    server,
    pair: "otp",
    mode: "both",
    kind: "weather",
  }).toString();
  return target.href;
}
async function pairingId(server, value) {
  const bytes = new TextEncoder().encode(server + "\0" + value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
async function rememberPairing(server, value) {
  const id = await pairingId(server, value);
  try {
    const list = JSON.parse(
      localStorage.getItem("regardless.tunnel.paired.v1") ?? "[]",
    );
    const next = [
      ...new Set([
        ...(Array.isArray(list)
          ? list.filter((entry) => typeof entry === "string")
          : []),
        id,
      ]),
    ].slice(-24);
    localStorage.setItem("regardless.tunnel.paired.v1", JSON.stringify(next));
  } catch {
    /* Pairing still works for this page load. */
  }
}
async function pairWithOtp(server, raw) {
  const otp = raw.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(otp))
    throw new Error("Enter the 6-digit code from Google Authenticator.");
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
  const message =
    data &&
    typeof data === "object" &&
    "error" in data &&
    typeof data.error === "string"
      ? data.error
      : "Pairing failed.";
  if (!response.ok) throw new Error(message);
  const issued =
    data &&
    typeof data === "object" &&
    "token" in data &&
    typeof data.token === "string"
      ? data.token
      : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(issued))
    throw new Error("The server did not return a valid access token.");
  await rememberPairing(server, issued);
  return issued;
}
function tunnelNameOrigin(raw) {
  let text = raw.trim();
  if (!text || /\s/.test(text) || text.length > 200) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (
      url.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
function buildPanel(fab) {
  const panel = document.createElement("dialog");
  panel.className = "server-panel";
  panel.id = "server-connection-panel";
  panel.setAttribute("aria-label", "Connect to a Regardless server");
  const head = document.createElement("div");
  head.className = "server-panel-head";
  const title = document.createElement("h2");
  title.textContent = "Connect to a server";
  const minimize = document.createElement("button");
  minimize.type = "button";
  minimize.setAttribute("aria-label", "Close server connection");
  minimize.textContent = "×";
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
  tunnelInput.id = "server-tunnel-name";
  const tunnelLabel = document.createElement("label");
  tunnelLabel.htmlFor = tunnelInput.id;
  tunnelLabel.className = "server-tunnel-label";
  tunnelLabel.textContent = "Have a tunnel name?";
  const byName = document.createElement("button");
  byName.type = "button";
  byName.className = "secondary";
  byName.textContent = "Connect by tunnel name";
  const connect = document.createElement("button");
  connect.type = "button";
  connect.textContent = "Connect";
  const camera = document.createElement("button");
  camera.type = "button";
  camera.className = "secondary";
  camera.textContent = "Scan QR with camera";
  camera.setAttribute(
    "aria-label",
    "Scan a server connection QR code with the camera",
  );
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "secondary";
  dismiss.textContent = "Use without a server";
  minimize.onclick = dismiss.onclick = () => panel.close();
  panel.addEventListener("close", () => {
    fab.setAttribute("aria-expanded", "false");
    fab.focus();
  });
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
    if (!server)
      return "That QR code is not a Regardless connection link or tunnel name.";
    saveServer(server);
    location.href = pairSyncUrl(server);
    return null;
  }
  camera.onclick = () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      status.textContent =
        "Camera scanning needs HTTPS and a browser with camera support. Paste the link instead.";
      return;
    }
    void scanQr(useScanned);
  };
  byName.onclick = () => {
    const server = tunnelNameOrigin(tunnelInput.value);
    if (!server) {
      status.textContent =
        "Enter a tunnel hostname like weather.example.com, or its HTTPS URL.";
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
  const nameActions = document.createElement("div");
  nameActions.className = "server-panel-row";
  nameActions.append(byName);
  panel.append(
    head,
    status,
    list,
    input,
    connectRow,
    tunnelLabel,
    tunnelInput,
    nameActions,
    actions,
  );
  document.body.append(panel);
  void discoverServers(list, status);
  return panel;
}

async function discoverServers(list, status) {
  const candidates = new Set(readServers());
  if (loopback) candidates.add("http://127.0.0.1:3000");
  const known = await tunnelServer();
  if (known) candidates.add(known);
  // The current document origin never needs to pair with itself.
  const targets = [
    ...new Set(
      [...candidates]
        .map(tunnelNameOrigin)
        .filter((origin) => origin && origin !== location.origin),
    ),
  ];
  if (!targets.length) {
    status.textContent =
      "No saved servers. Paste a connection link from your host.";
    return;
  }
  const results = await Promise.all(
    targets.map(async (origin) => ({ origin, ok: await online(origin) })),
  );
  const found = results.filter((item) => item.ok).map((item) => item.origin);
  list.replaceChildren();
  if (!found.length) {
    status.textContent =
      "No online servers found. Paste a connection link, or continue without a server.";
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
          status.textContent =
            error instanceof Error
              ? error.message
              : "Could not reach the server to pair.";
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
}
function mount() {
  // Explicit invitation links are handled even if the page is server-hosted.
  if (/\/browser-weather-sync(?:\.html)?\/?$/i.test(location.pathname)) return;
  const direct = linkParts(location.href);
  if (direct) {
    saveServer(direct.server);
    goToSync(direct);
    return;
  }
  // Server-rendered pages already talk to their host. Only the static browser
  // runtime needs a way to optionally attach a separate archive server.
  if (
    document.documentElement.dataset.runtime !== "browser" ||
    document.querySelector(".server-fab")
  )
    return;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = new URL("./server-connect.css", import.meta.url).href;
  css.addEventListener(
    "load",
    () => {
      const fab = document.createElement("button");
      fab.type = "button";
      fab.className = "server-fab";
      fab.title = "Connect to a server";
      fab.setAttribute("aria-label", "Connect to a server");
      fab.setAttribute("aria-controls", "server-connection-panel");
      fab.setAttribute("aria-expanded", "false");
      fab.textContent = "Connect to an archive";
      let panel;
      fab.onclick = () => {
        panel ??= buildPanel(fab);
        if (!panel.open) panel.showModal();
        fab.setAttribute("aria-expanded", "true");
      };
      const forecastMenu = document.querySelector("#home-forecast-menu .home-weather-options");
      if (forecastMenu) {
        const row = document.createElement("div");
        row.className = "forecast-menu-options server-connect-row";
        row.append(fab);
        forecastMenu.append(row);
      } else {
        const entry = document.createElement("div");
        entry.className = "server-connect-inline";
        entry.append(fab);
        document.body.append(entry);
      }
    },
    { once: true },
  );
  document.head.append(css);
}
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", mount, { once: true });
else mount();
