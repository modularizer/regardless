/** Shared upstream access stays cached, bounded and within the provider's request budget. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const hour = 3_600_000;
let getSource: typeof import("./upstream.js").getSource;
const stub = (reply: () => Response | Promise<Response>) => {
  const fetcher = vi.fn((_url: URL) => Promise.resolve(reply()));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-10T12:00:00Z") });
  vi.resetModules();
  ({ getSource } = await import("./upstream.js"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares one request between callers, then serves the cache until it expires", async () => {
  const fetcher = stub(() => new Response("a"));
  const url = new URL("https://example.com/a");
  const [first, second] = await Promise.all([getSource(url, hour), getSource(url, hour)]);
  expect(first).toBe(second);
  await getSource(url, hour);
  expect(fetcher).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + hour);
  await getSource(url, hour);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("honors a later MET Norway expiry and ignores an unreadable one", async () => {
  const expires = "Tue, 10 Mar 2026 15:00:00 GMT";
  stub(() => new Response("a", { headers: { expires } }));
  expect((await getSource(new URL("https://api.met.no/a"), hour)).expires).toBe(Date.parse(expires));
  stub(() => new Response("a", { headers: { expires: "later" } }));
  expect((await getSource(new URL("https://api.met.no/b"), hour)).expires).toBe(Date.now() + hour);
  stub(() => new Response("a"));
  expect((await getSource(new URL("https://api.met.no/c"), hour)).expires).toBe(Date.now() + hour);
});
it("rejects failed, empty and oversized responses without caching them", async () => {
  const url = new URL("https://example.com/a");
  stub(() => new Response("no", { status: 502 }));
  await expect(getSource(url, hour)).rejects.toThrow("example.com returned 502");
  stub(() => new Response(null));
  await expect(getSource(url, hour)).rejects.toThrow("returned 200");
  stub(() => new Response("x".repeat(2_000_001)));
  await expect(getSource(url, hour)).rejects.toThrow("size limit");
  stub(() => new Response("ok"));
  expect((await getSource(url, hour)).body).toBe("ok");
});
it("stops at the hourly Open-Meteo budget and recovers once the hour passes", async () => {
  const fetcher = stub(() => new Response("a"));
  const ask = (i: number) => getSource(new URL("https://api.open-meteo.com/" + i), hour);
  for (let i = 0; i < 45; i++) await ask(i);
  await expect(ask(45)).rejects.toThrow("budget");
  expect(fetcher).toHaveBeenCalledTimes(45);
  vi.setSystemTime(Date.now() + hour);
  await expect(ask(46)).resolves.toMatchObject({ body: "a" });
});
it("limits concurrent requests and evicts the oldest cached entry", async () => {
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  stub(async () => (await gate, new Response("a")));
  const url = (i: number) => new URL("https://example.com/" + i);
  const waiting = Array.from({ length: 15 }, (_, i) => getSource(url(i), hour));
  await expect(getSource(url(15), hour)).rejects.toThrow("busy");
  release();
  await Promise.all(waiting);
  const fetcher = stub(() => new Response("b"));
  for (let i = 15; i <= 200; i++) await getSource(url(i), hour);
  fetcher.mockClear();
  expect((await getSource(url(1), hour)).body).toBe("a");
  expect((await getSource(url(0), hour)).body).toBe("b");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
