"use strict";

const scope = new URL(self.registration.scope);
const prefix = "regardless-pwa:" + scope.pathname + ":";
const cacheName = prefix + "v1";
const shell = new URL("./regardless-offline.html", scope).href;
const badge = new URL("./pwa-icon-192.png", scope).href;
const installAssets = [
  [shell, "text/html"],
  [badge, "image/png"],
];
const safeEntry = new Set([new URL("./", scope).href, new URL("./ask.html", scope).href]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      // Provision only static, public assets. Never persist a credentialed response.
      const assets = await Promise.all(
        installAssets.map(async ([url, mime]) => {
          const response = await fetch(url, { credentials: "omit", cache: "no-store", redirect: "error", mode: "same-origin" });
          if (
            !response.ok ||
            response.url !== url ||
            response.headers.get("content-type")?.split(";")[0]?.trim() !== mime ||
            response.headers.get("cache-control")?.match(/(?:^|,)\s*private(?:\s*(?:=|,|$))/i)
          ) {
            throw new Error("Invalid Regardless offline asset");
          }
          return [url, response];
        }),
      );
      const cache = await caches.open(cacheName);
      await Promise.all(assets.map(([url, response]) => cache.put(url, response)));
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(prefix) && key !== cacheName).map((key) => caches.delete(key)))),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== scope.origin || request.headers.has("authorization")) return;

  // Exact URL matching excludes all query strings, tokenized links and all private API/HTML.
  // Online results and authenticated responses pass through without ever being written to Cache Storage.
  if (request.mode === "navigate" && safeEntry.has(request.url)) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(cacheName);
        return (await cache.match(shell)) ?? Response.error();
      }),
    );
  } else if (request.destination === "image" && request.url === badge) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(cacheName);
        return (await cache.match(badge)) ?? Response.error();
      }),
    );
  }
});

// Push payload fields are still treated as data. Clicks are navigation only.
const pushPages = new Set([
  "/",
  "/ask.html",
  "/watch.html",
  "/wardrobe.html",
  "/sports.html",
  "/marine.html",
  "/sensors.html",
  "/source-studio.html",
  "/component-library.html",
]);
const pushImages = new Set(["/pwa-icon-192.png", "/pwa-icon-512.png"]);
const pushText = (v, n) => (typeof v === "string" && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v) ? v.trim().slice(0, n) : "");
self.addEventListener("push", (event) => {
  let data;
  try {
    if (!event.data || event.data.text().length > 2400) return;
    data = event.data.json();
  } catch {
    return;
  }
  const title = pushText(data?.title, 80);
  if (!title) return;
  const links = Object.create(null),
    max = Math.min(2, self.Notification?.maxActions ?? 2);
  const actions = (Array.isArray(data.actions) ? data.actions : []).slice(0, max).flatMap((a) => {
    const label = pushText(a?.title, 32);
    if (
      !label ||
      typeof a?.action !== "string" ||
      !/^[a-z][a-z0-9_-]{0,23}$/.test(a.action) ||
      !pushPages.has(a.path) ||
      Object.hasOwn(links, a.action)
    )
      return [];
    links[a.action] = a.path;
    return [{ action: a.action, title: label }];
  });
  event.waitUntil(
    self.registration.showNotification(title, {
      body: pushText(data.body, 220),
      icon: badge,
      ...(pushImages.has(data.image) ? { image: new URL(data.image, scope.origin).href } : {}),
      ...(actions.length ? { actions } : {}),
      data: { path: pushPages.has(data.path) ? data.path : "/ask.html", links },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data ?? {};
  const selected = event.action && Object.hasOwn(data.links ?? {}, event.action) ? data.links[event.action] : data.path;
  const dest = new URL(pushPages.has(selected) ? selected : "/ask.html", scope.origin).href;
  event.waitUntil(
    (async () => {
      const existing = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((c) => c.url === dest);
      if (existing) {
        await existing.focus();
        return;
      }
      await self.clients.openWindow(dest);
    })(),
  );
});
