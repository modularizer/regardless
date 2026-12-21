/** Static-host redirects must not poison later navigations served from the cache. */
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { browserServiceWorker } from "../scripts/browser-service-worker.mjs";

function cachedNavigation(prior, path = "browser-weather-sync") {
  const listeners = new Map();
  const self = {
    registration: { scope: "https://weather.test/" },
    addEventListener: (type, listener) => listeners.set(type, listener),
  };
  runInNewContext(browserServiceWorker(["index.html", "browser-weather-sync.html"], [], "fixture"), {
    self,
    URL,
    Response,
    caches: { open: async () => ({ match: async (key) => (typeof prior === "function" ? prior(key) : prior) }) },
  });
  let reply;
  listeners.get("fetch")({
    request: { method: "GET", headers: new Headers(), mode: "navigate", redirect: "manual", url: "https://weather.test/" + path },
    respondWith: (result) => {
      reply = result;
    },
  });
  return reply;
}

test("returns redirected cached HTML as a fresh navigation response", async () => {
  for (const path of ["browser-weather-sync", "", "here"]) {
    const cached = new Response("<h1>Weather sync</h1>", { headers: { "content-type": "text/html; charset=utf-8" } });
    Object.defineProperty(cached, "redirected", { value: true });
    const response = await cachedNavigation(cached, path);
    expect(response.redirected).toBe(false);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toBe("<h1>Weather sync</h1>");
  }
});

test("keeps an ordinary cached response intact", async () => {
  const cached = new Response("static shell");
  expect(await cachedNavigation(cached)).toBe(cached);
});

test("keeps named static pages ahead of the weather path fallback", async () => {
  const response = await cachedNavigation((key) => new Response(key));
  expect(await response.text()).toBe("https://weather.test/browser-weather-sync.html");
});

test("maps the here weather route to the home shell", async () => {
  const response = await cachedNavigation((key) => new Response(key), "here");
  expect(await response.text()).toBe("https://weather.test/index.html");
});

test("activates an update only after every static asset is cached", async () => {
  const listeners = new Map(),
    steps = [];
  const self = {
    registration: { scope: "https://weather.test/" },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: async () => {
      steps.push("activate");
    },
  };
  runInNewContext(browserServiceWorker(["index.html"], [], "fixture"), {
    self,
    URL,
    Request,
    caches: {
      open: async () => ({
        addAll: async () => {
          steps.push("cached");
        },
      }),
    },
  });
  let installed;
  listeners.get("install")({
    waitUntil: (result) => {
      installed = result;
    },
  });
  await installed;
  expect(steps).toEqual(["cached", "activate"]);
});
