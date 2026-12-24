/** Static-host redirects must not poison later navigations served from the cache. */
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserServiceWorker, browserShellEntries } from "../scripts/browser-service-worker.mjs";

function cachedNavigation(prior, path = "browser-weather-sync") {
  const listeners = new Map();
  const self = {
    registration: { scope: "https://weather.test/" },
    addEventListener: (type, listener) => listeners.set(type, listener),
  };
  runInNewContext(browserServiceWorker(["index.html", "browser-weather-sync.html"], ["index.html"], "fixture"), {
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

test("activates an update after the required shell, not optional downloads", async () => {
  const listeners = new Map(),
    steps = [];
  const self = {
    registration: { scope: "https://weather.test/" },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: async () => {
      steps.push("activate");
    },
  };
  runInNewContext(browserServiceWorker(["index.html","downloads/missing.tar.gz"], ["index.html"], "fixture"), {
    self,
    URL,
    Request,
    caches: {
      open: async () => ({
        addAll: async (requests) => {
          expect(requests.map(request=>new URL(request.url).pathname)).toEqual(["/index.html"]);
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

test("uses only the new known static asset, never a private response or provider request", async () => {
  const listeners = new Map(), put = [], fetches = [];
  const self = { registration: { scope: "https://weather.test/" }, addEventListener: (type, listener) => listeners.set(type, listener) };
  runInNewContext(browserServiceWorker(["index.html", "extra.js", "private.js"], ["index.html"], "fixture"), {
    self, URL, Request, Response,
    caches: {open: async () => ({match: async () => undefined, put: async (key) => put.push(key)})},
    fetch: async request => {
      fetches.push(request);
      return new Response("static", {headers: {"cache-control": request.url.endsWith("private.js") ? "private" : "public"}});
    },
  });
  const request = url => ({method:"GET", mode:"cors", headers:new Headers(), url});
  async function read(url) {
    let reply;
    listeners.get("fetch")({request:request(url), respondWith:r=>{reply=r;}});
    return reply;
  }
  expect(await (await read("https://weather.test/extra.js")).text()).toBe("static");
  expect(fetches[0].credentials).toBe("omit");
  expect(fetches[0].cache).toBe("reload");
  await read("https://weather.test/private.js");
  expect(await read("https://weather.test/api/forecast?latitude=1")).toBeUndefined();
  expect(put).toEqual(["https://weather.test/extra.js"]);
});

test("discovers required transitive shell modules and refuses missing dependencies", async () => {
  const root = await mkdtemp(join(tmpdir(),"regardless-shell-test-"));
  try {
    const content = {
      "index.html": '<script>({ "href":"./home.css" })</script>',
      "runtime.js": "", "pwa.js": "", "home-weather.js": 'import "./dep.js";',
      "dep.js": 'export const value=1;', "home.css": "", "optional.js": "throw Error('optional');",
    };
    await Promise.all(Object.entries(content).map(([file, text])=>writeFile(join(root,file),text)));
    const entries=Object.keys(content);
    expect(await browserShellEntries(root,entries,"runtime.js")).toEqual(["dep.js","home-weather.js","home.css","index.html","pwa.js","runtime.js"]);
    await expect(browserShellEntries(root,entries.filter(path=>path!=="dep.js"),"runtime.js")).rejects.toThrow("Missing required browser shell asset: dep.js");
  } finally { await rm(root,{recursive:true,force:true}); }
});
