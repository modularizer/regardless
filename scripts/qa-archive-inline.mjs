/** Run with sandboxed Electron to exercise the real static archive entry. */
import assert from "node:assert/strict";
import { app, BrowserWindow } from "electron";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
const files = new Set(["pwa.js", "server-connect.js", "server-connect.css", "server-connection.js", "server-qr-scan.js"]);
const requests = [];
const server = createServer(async (request, response) => {
  const route = new URL(request.url, "http://127.0.0.1").pathname;
  requests.push(route);
  const file = route.slice(1);
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'");
  if (files.has(file)) {
    response.setHeader("Content-Type", file.endsWith(".css") ? "text/css" : "text/javascript");
    response.end(await readFile(new URL("../public/" + file, import.meta.url)));
  } else if (route === "/regardless-sw.js") {
    response.setHeader("Content-Type", "text/javascript");
    response.end("self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));");
  } else if (["/static", "/here", "/archive"].includes(route)) {
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><html ${route !== "/here" ? 'data-runtime="browser"' : ""}><head>
      <script type="module" src="/pwa.js"></script></head><body>
      <button id="home-forecast-menu-toggle">Options</button>
      ${route === "/archive" ? "" : '<section id="home-forecast-menu" hidden aria-label="Options"></section>'}
      <main><textarea id="ask">Retained question</textarea><button id="send">Send</button></main>
      </body></html>`);
  } else {
    response.writeHead(404).end();
  }
});
let window;
async function until(expression) {
  for (let i = 0; i < 100; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await wait(20);
  }
  throw Error("Did not settle: " + expression);
}
async function run() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  window = new BrowserWindow({
    show: true, width: 390, height: 700,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  // Exercise layout and the invitation flow with no real service or credentials.
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(origin + "/") });
  });
  window.webContents.on("console-message", event => console.error(event.message));
  const js = async (text) => { try {return await window.webContents.executeJavaScript(text);} catch(error) {throw new Error(text, {cause:error});} };
  const trigger = "document.querySelector('.server-connect-trigger')";
  const panel = "document.getElementById('server-connection-panel')";
  await window.loadURL(origin + "/here");
  await js("import('/server-connect.js').then(() => true)");
  assert.equal(await js(`!!${trigger} || !!${panel}`), false);
  await window.loadURL(origin + "/static");
  window.setSize(390, 700);
  await until("innerWidth >= 320");
  await until(`!!${trigger}`);
  await until("navigator.serviceWorker.getRegistration().then(registration => !!registration)");
  assert.equal(await js(`!!${panel} || !!document.querySelector('dialog[open], .server-fab')`), false);
  assert.equal(requests.includes("/tunnel.json"), false, "opening the page is not consent to discovery");
  assert.equal(await js(`${trigger}.closest('#home-forecast-menu').hidden`), true);
  assert.equal(await js(`(() => { const b=document.querySelector('#send').getBoundingClientRect(); return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.id ?? JSON.stringify([innerWidth,innerHeight,b.x,b.y,b.width,b.height]); })()`), "send");
  await js(`document.getElementById('home-forecast-menu').hidden=false; ${trigger}.click()`);
  await until(`!!${panel} && !${panel}.hidden`);
  assert.equal(await js(`getComputedStyle(${panel}).position`), "static");
  assert.equal(await js(`${panel}.getBoundingClientRect().bottom <= innerHeight || document.body.scrollHeight > innerHeight`), true);
  assert.equal(await js("!!document.querySelector('dialog[open]')"), false);
  assert.equal(await js(`${panel}.getBoundingClientRect().top >= document.querySelector('#send').getBoundingClientRect().bottom`), true);
  await js(`${panel}.querySelector('button[aria-label="Close server connection"]').click()`);
  assert.equal(await js(`${panel}.hidden`), true);
  assert.equal(await js("document.querySelector('#ask').value"), "Retained question");

  await window.loadURL(origin + "/archive");
  await until(`!!${trigger}`);
  assert.equal(await js(`${trigger}.parentElement.matches('[data-archive-settings]')`), true);
  assert.equal(await js(`getComputedStyle(${trigger}).position`), "static");

  const invite = new URLSearchParams({ server: "https://archive.example.com", token: "A".repeat(43) });
  await window.loadURL(origin + "/here#" + invite);
  await until(`!!${panel} && ${panel}.querySelector('input[inputmode=numeric]') !== null`);
  assert.equal(await js("location.hash"), "");
  assert.equal(await js("!!document.querySelector('dialog[open]')"), false);
  assert.equal(await js(`${panel}.querySelector('h2').textContent`), "Archive invitation");
  console.log("Archive setup stayed out of Ask in Chromium; the options action and explicit invitation opened inline without a modal.");
}
const deadline = setTimeout(() => app.exit(1), 20000);
function finish(code) {
  clearTimeout(deadline);
  window?.destroy();
  server.close();
  app.exit(code);
}
void run().then(() => finish(0), (error) => {
  console.error(error);
  finish(1);
});
