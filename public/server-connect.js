/** Optional server discovery and connection. The site stays fully usable with no server. */
import { scanQr } from "./server-qr-scan.js";
import { readServers, saveServer, linkParts, tunnelServer, online, tunnelNameOrigin, connectInPlace } from "./server-connection.js";
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
let connectedServer;
async function connectHere(input, status) {
  let authenticated = false;
  try {
    const result = await connectInPlace(input, {
      connected: ({ server }) => {
        authenticated = true;
        connectedServer = server;
        const trigger = document.querySelector(".server-connect-trigger");
        if (trigger) {
          trigger.dataset.connected = "true";
          trigger.title = "Archive connected to " + new URL(server).hostname;
        }
        status.textContent = "Connected · syncing saved weather…";
      },
    });
    status.textContent = "Connected · " + result.summary;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not connect.";
    status.textContent = authenticated ? "Connected · " + message : message;
  }
}
function buildPanel(close, invitation = null) {
  const panel = document.createElement("section");
  panel.className = "server-panel";
  panel.id = "server-connection-panel";
  panel.setAttribute("aria-labelledby", "server-connection-title");
  const head = document.createElement("div");
  head.className = "server-panel-head";
  const title = document.createElement("h2");
  title.id = "server-connection-title";
  title.tabIndex = -1;
  title.textContent = invitation ? "Archive invitation" : "Connect to an archive";
  const minimize = document.createElement("button");
  minimize.type = "button";
  minimize.setAttribute("aria-label", "Close server connection");
  minimize.textContent = "×";
  head.append(title, minimize);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = connectedServer ? "Connected to " + new URL(connectedServer).hostname : "Checking for online servers…";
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
  camera.setAttribute("aria-label", "Scan a server connection QR code with the camera");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "secondary";
  dismiss.textContent = "Use without a server";
  minimize.onclick = dismiss.onclick = close;
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    close();
  });
  function showInvitation(parts) {
    if (parts.access && parts.access !== "access") {
      status.textContent = "Use an access link to connect this browser.";
      return;
    }
    status.textContent = "Enter your authenticator code to connect.";
    list.replaceChildren(pairForm(parts, status));
    list.querySelector("input")?.focus();
  }
  connect.onclick = () => {
    const parts = linkParts(input.value);
    if (!parts) {
      status.textContent = "That link is missing a server or token.";
      return;
    }
    saveServer(parts.server);
    showInvitation(parts);
  };
  function useScanned(raw) {
    const parts = linkParts(raw);
    if (parts) {
      saveServer(parts.server);
      showInvitation(parts);
      return null;
    }
    const server = tunnelNameOrigin(raw);
    if (!server) return "That QR code is not a Regardless connection link or tunnel name.";
    saveServer(server);
    showInvitation({ server });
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
    showInvitation({ server });
  };
  const connectRow = document.createElement("div");
  connectRow.className = "server-panel-row";
  connectRow.append(connect, camera);
  const actions = document.createElement("p");
  actions.append(dismiss);
  const nameActions = document.createElement("div");
  nameActions.className = "server-panel-row";
  nameActions.append(byName);
  const more = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Other connection methods";
  more.append(summary, input, connectRow, tunnelLabel, tunnelInput, nameActions);
  panel.append(head, status, list, more, actions);
  if (invitation?.access && invitation.access !== "access") {
    status.textContent = "Use an archive access link to connect this browser.";
  } else if (invitation) {
    status.textContent = "Enter your authenticator code to connect.";
    list.append(pairForm(invitation, status));
  } else {
    void discoverServers(list, status);
  }
  return panel;
}

async function discoverServers(list, status) {
  const candidates = new Set(readServers());
  if (loopback) candidates.add("http://127.0.0.1:3000");
  const known = await tunnelServer();
  if (known) candidates.add(known);
  // The current document origin never needs to pair with itself.
  const targets = [...new Set([...candidates].map(tunnelNameOrigin).filter((origin) => origin && origin !== location.origin))];
  if (!targets.length) {
    status.textContent = "No saved servers. Paste a connection link from your host.";
    return;
  }
  const results = await Promise.all(targets.map(async (origin) => ({ origin, ok: await online(origin) })));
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
    const form = pairForm({ server: origin }, status);
    item.append(label, form);
    list.append(item);
  }
}
function pairForm(parts, status) {
  const form = document.createElement("form");
  form.className = "server-pair";
  const otp = document.createElement("input");
  otp.type = "text";
  otp.inputMode = "numeric";
  otp.autocomplete = "one-time-code";
  otp.maxLength = 7;
  otp.required = true;
  otp.placeholder = "Authenticator code";
  otp.setAttribute("aria-label", "Google Authenticator code for " + parts.server);
  const use = document.createElement("button");
  use.type = "submit";
  use.textContent = "Connect";
  form.onsubmit = (event) => {
    event.preventDefault();
    otp.disabled = true;
    use.disabled = true;
    status.textContent = "Connecting…";
    void (async () => {
      try {
        await connectHere({ ...parts, otp: otp.value }, status);
      } finally {
        otp.disabled = false;
        use.disabled = false;
        otp.value = "";
      }
    })();
  };
  otp.addEventListener("input", () => {
    if (!use.disabled && /^\d{6}$/.test(otp.value.replace(/\s+/g, ""))) form.requestSubmit();
  });
  form.append(otp, use);
  return form;
}
function mount() {
  // Only a deliberate options action, or an explicit invitation URL, can
  // display archive setup. No discovery or connection runs on an ordinary load.
  const direct = linkParts(location.href);
  if ((!direct && document.documentElement.dataset.runtime !== "browser") || document.querySelector("[data-archive-settings]")) return;
  if (direct) history.replaceState(history.state, "", location.pathname + location.search);
  const options = document.getElementById("home-forecast-menu");
  const optionsToggle = document.getElementById("home-forecast-menu-toggle");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = new URL("./server-connect.css", import.meta.url).href;
  document.head.append(css);

  const entry = document.createElement("div");
  entry.dataset.archiveSettings = "";
  entry.className = "server-connect-inline";
  if (direct && document.querySelector("main")) document.querySelector("main").before(entry);
  else document.body.append(entry);

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "server-connect-trigger";
  trigger.textContent = "Archive connection";
  trigger.setAttribute("aria-controls", "server-connection-panel");
  trigger.setAttribute("aria-expanded", "false");
  if (options) {
    const row = document.createElement("div");
    row.className = "forecast-menu-group server-connect-row";
    row.append(trigger);
    options.append(row);
  } else {
    entry.append(trigger);
  }

  let panel;
  function close() {
    if (!panel) return;
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    (trigger.getClientRects().length ? trigger : optionsToggle)?.focus();
  }
  function open(invitation = null, focused = false) {
    if (!panel) {
      panel = buildPanel(close, invitation);
      entry.append(panel);
    }
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    if (focused) {
      if (options && !options.hidden) optionsToggle?.click();
      panel.scrollIntoView({ block: "nearest" });
      panel.querySelector("h2")?.focus({ preventScroll: true });
    }
  }
  trigger.onclick = () => {
    if (panel && !panel.hidden) close();
    else open(null, true);
  };
  if (direct) open(direct);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
else mount();
