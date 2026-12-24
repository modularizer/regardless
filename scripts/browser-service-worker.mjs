/** Generate the static shell worker; provider records remain in IndexedDB. */
import { appPagePath, unknownWeatherPath } from "../public/weather-path.js";
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import ts from "typescript";

/** Cache the actual home entry graph atomically, not every optional feature,
 * download, image, OCR engine or report in the repository. */
export async function browserShellEntries(output, entries, runtime) {
  const known = new Set(entries), required = new Set();
  const html = await readFile(join(output, "index.html"), "utf8");
  const roots = ["index.html", runtime, "pwa.js", "home-weather.js"];
  for (const match of html.matchAll(/"href":"\.\/([^"]+)"/g)) {
    if (known.has(match[1])) roots.push(match[1]);
  }
  async function visit(path) {
    if (required.has(path)) return;
    if (!known.has(path)) throw new Error("Missing required browser shell asset: " + path);
    required.add(path);
    if (!path.endsWith(".js")) return;
    const content = await readFile(join(output, path), "utf8");
    for (const { fileName } of ts.preProcessFile(content, true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const relative = posix.normalize(posix.join(posix.dirname(path), fileName));
      await visit(relative);
    }
  }
  for (const path of roots) await visit(path);
  return [...required].sort();
}

export function browserServiceWorker(entries, coreEntries, revision, coreHashes = {}) {
  return `/* Generated static-only offline shell. Weather data belongs exclusively in IndexedDB. */
const root = new URL("./", self.registration.scope);
const prefix = "regardless-browser-shell:" + root.pathname + ":";
const name = prefix + ${JSON.stringify(revision)};
const assets = new Set(${JSON.stringify(entries)}.map(path => new URL(path, root).href));
const core = new Set(${JSON.stringify(coreEntries)}.map(path => new URL(path, root).href));
const revision = ${JSON.stringify(revision)};
const hashes = new Map(Object.entries(${JSON.stringify(coreHashes)}).map(([path, hash])=>[new URL(path,root).href,hash]));
self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(name);
  try {
    // Unique installation URLs bypass an older CDN cache entry; store them
    // under the canonical paths that the current release actually requests.
    const installAsset = async url => {
      const versioned = new URL(url);
      versioned.searchParams.set("release", revision);
      const response = await fetch(new Request(versioned, { credentials: "omit", cache: "reload" }));
      if (!response.ok || new URL(response.url || versioned).origin !== root.origin) throw new Error("Shell asset unavailable");
      if (url.endsWith(".html")) {
        const html = await response.clone().text();
        if (!html.includes('name="regardless-release" content="' + revision + '"')) throw new Error("Shell HTML release mismatch");
      } else if (hashes.has(url)) {
        const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
        const actual = Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,"0")).join("");
        if (actual !== hashes.get(url)) throw new Error("Shell asset release mismatch");
      }
      await cache.put(url,response);
    };
    const pending = [...core];
    for (let i = 0; i < pending.length; i += 8) {
      const batch = await Promise.allSettled(pending.slice(i,i+8).map(installAsset));
      const failed = batch.find(result=>result.status === "rejected");
      if (failed) throw failed.reason;
    }
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  await self.skipWaiting();
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener("message", event => {
  if (event.data?.type === "regardless:release" && event.ports?.[0]) event.ports[0].postMessage({type:"regardless:release",revision});
});
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("authorization")) return;
  const url = new URL(request.url);
  const navigation = request.mode === "navigate" && url.origin === root.origin && url.pathname.startsWith(root.pathname);
  const weatherPath = new RegExp(${JSON.stringify(appPagePath.source)}, "i");
  const appPath = "/" + url.pathname.slice(root.pathname.length);
  const unfamiliar = new RegExp(${JSON.stringify(unknownWeatherPath.source)}, "i");
  const index = navigation && (url.pathname === root.pathname || weatherPath.test(appPath) || unfamiliar.test(appPath));
  // Cached HTML is a static shell. An Ask draft or journal query stays in the address bar; it is not a separate cached document.
  let cleanPath = url.pathname;
  if (cleanPath.toLowerCase().endsWith(".html")) cleanPath = cleanPath.slice(0, -5);
  while (cleanPath.length > 1 && cleanPath.endsWith("/")) cleanPath = cleanPath.slice(0, -1);
  const pageKey = new URL(cleanPath + ".html", root).href;
  // Explicit static pages take precedence over the permissive weather route grammar.
  const key = navigation && assets.has(pageKey) ? pageKey
    : index ? new URL("index.html", root).href : url.href;
  if (!assets.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(name);
    const prior = await cache.match(key);
    // Static hosts redirect .html assets to clean URLs. Chromium rejects a
    // redirected cached response for a navigation whose redirect mode is manual.
    // Rewrap the public shell so existing caches also recover without data loss.
    if (prior) return navigation && prior.redirected
      ? new Response(prior.body, { status: prior.status, statusText: prior.statusText, headers: prior.headers })
      : prior;
    // Cache missing known static assets on first use. Do not store arbitrary
    // fetches, provider data, private responses or distribution downloads.
    const response = await fetch(new Request(key, { credentials: "omit", cache: "reload" }));
    if (response.ok && new URL(response.url || key).origin === root.origin &&
        !/\\b(?:private|no-store)\\b/i.test(response.headers.get("cache-control") || "") &&
        !new URL(key).pathname.startsWith(new URL("downloads/", root).pathname)) {
      try { await cache.put(key, response.clone()); } catch { /* A quota failure cannot prevent using a valid static response. */ }
    }
    return navigation && response.redirected
      ? new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers })
      : response;
  })());
});
`;
}
