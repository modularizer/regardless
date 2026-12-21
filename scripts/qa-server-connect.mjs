/** Run with Electron: electron --ozone-platform=headless scripts/qa-server-connect.mjs */
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";

const assets = new Set([
  "pwa.js",
  "server-connect.js",
  "server-connect.css",
  "server-qr-scan.js",
]);
const requests = [];
const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  requests.push(path);
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'",
  );
  response.setHeader("X-Content-Type-Options", "nosniff");
  const file = path.slice(1);
  if (assets.has(file)) {
    response.setHeader(
      "Content-Type",
      file.endsWith(".css") ? "text/css" : "text/javascript",
    );
    response.end(await readFile(new URL("../public/" + file, import.meta.url)));
    return;
  }
  if (path === "/connectionStatus") {
    response.setHeader("Content-Type", "application/json");
    response.end('{"service":"regardless","version":1}');
    return;
  }
  if (["/here", "/static", "/browser-weather-sync"].includes(path)) {
    response.setHeader("Content-Type", "text/html");
    const runtime = path === "/static" ? ' data-runtime="browser"' : "";
    response.end(`<!doctype html><html${runtime}><head><script type="module" src="/pwa.js"></script></head>
      <body><main aria-label="Forecast">Forecast</main></body></html>`);
    return;
  }
  response.writeHead(404).end();
});
let window;
async function sees(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await window.webContents.executeJavaScript(check)) return;
    await wait(20);
  }
  throw new Error(message);
}

async function run() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const installedAt = "http://127.0.0.1:" + server.address().port;
  window = new BrowserWindow({
    show: false,
    width: 450,
    height: 600,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // All checks are local. Do not touch an actual saved archive or localhost:3000.
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(installedAt + "/") });
  });
  await window.loadURL(installedAt + "/here");
  await sees(
    "document.querySelector('main')?.textContent === 'Forecast'",
    "Forecast missing",
  );
  assert.equal(
    await window.webContents.executeJavaScript(
      "!!document.querySelector('.server-panel,.server-fab')",
    ),
    false,
  );
  assert.equal(requests.includes("/connectionStatus"), false);
  assert.equal(requests.includes("/server-connect.css"), false);

  await window.loadURL(installedAt + "/static");
  window.setSize(450, 600);
  await sees(
    "!!document.querySelector('.server-fab')",
    "Static browser connection control missing",
  );
  assert.equal(
    await window.webContents.executeJavaScript(
      "!!document.querySelector('#server-connection-panel')",
    ),
    false,
  );
  assert.equal(requests.includes("/tunnel.json"), false);
  await window.webContents.executeJavaScript(
    "document.querySelector('.server-fab').click()",
  );
  const panel = "document.querySelector('#server-connection-panel')";
  await sees(panel + "?.open", "Connection dialog did not open");
  assert.equal(
    await window.webContents.executeJavaScript(
      `getComputedStyle(${panel}).position`,
    ),
    "fixed",
  );
  assert.equal(
    await window.webContents.executeJavaScript(`(() => {
      const rect = ${panel}.getBoundingClientRect();
      return rect.width > 0 && rect.right <= innerWidth && rect.left >= 0 && rect.height <= innerHeight;
    })()`),
    true,
  );
  await sees(
    "!document.querySelector('#server-connection-panel [role=status]').textContent.startsWith('Checking')",
    "Discovery did not finish",
  );
  assert.equal(
    requests.includes("/connectionStatus"),
    false,
    "The page must not try to pair with itself",
  );
  await window.webContents.executeJavaScript(
    "document.querySelector('button[aria-label=\"Close server connection\"]').click()",
  );
  await sees(
    "!document.querySelector('#server-connection-panel').open",
    "Dialog did not close",
  );
  await sees(
    "document.activeElement?.matches('.server-fab')",
    "Close did not restore trigger focus",
  );

  const destination = new Promise((resolve) => {
    const listener = (_event, address) => {
      if (new URL(address).pathname !== "/browser-weather-sync") return;
      window.webContents.off("did-navigate", listener);
      resolve(address);
    };
    window.webContents.on("did-navigate", listener);
  });
  const invite = new URLSearchParams({
    server: installedAt,
    token: "A".repeat(43),
  });
  await window.loadURL(installedAt + "/here#" + invite).catch((error) => {
    if (!String(error).includes("ERR_ABORTED")) throw error;
  });
  const routed = new URL(await destination);
  assert.equal(routed.hash, "#" + invite);
  assert.equal(
    await window.webContents.executeJavaScript(
      "!!document.querySelector('.server-fab')",
    ),
    false,
  );
  console.log(
    "Hosted /here is clean, static pairing opens a styled dialog under CSP, and explicit invitations still route.",
  );
}

const deadline = setTimeout(() => app.exit(1), 20000);
void run().then(
  () => {
    clearTimeout(deadline);
    window?.destroy();
    server.close();
    app.exit(0);
  },
  (error) => {
    console.error(error);
    clearTimeout(deadline);
    window?.destroy();
    server.close();
    app.exit(1);
  },
);
app.on("window-all-closed", () => {});
