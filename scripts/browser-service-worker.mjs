/** Generate the static shell worker; provider records remain in IndexedDB. */
import { appPagePath, unknownWeatherPath } from "../public/weather-path.js";

export function browserServiceWorker(entries, lazyAssets, revision) {
  return `/* Generated static-only offline shell. Weather data belongs exclusively in IndexedDB. */
const root = new URL("./", self.registration.scope);
const prefix = "regardless-browser-shell:" + root.pathname + ":";
const name = prefix + ${JSON.stringify(revision)};
const assets = new Set(${JSON.stringify(entries)}.map(path => new URL(path, root).href));
const lazy = new Set(${JSON.stringify(lazyAssets)}.map(path => new URL(path, root).href));
self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(name);
  await cache.addAll([...assets].filter(url => !lazy.has(url)).map(url => new Request(url, { credentials: "omit", cache: "reload" })));
  // Activate the repaired shell without reloading pages or discarding active drafts.
  await self.skipWaiting();
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key);
  await self.clients.claim();
})()));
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
    const response = await fetch(request);
    if (lazy.has(key) && response.ok) {
      try { await cache.put(key, response.clone()); } catch { /* OCR can finish even if future offline caching fails. */ }
    }
    return response;
  })());
});
`;
}
