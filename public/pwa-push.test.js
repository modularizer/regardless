import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";
const pathname = new URL("./regardless-sw.js", import.meta.url);
function worker() {
  const listeners = new Map();
  const show = vi.fn(async () => {}),
    open = vi.fn(async () => {});
  const self = {
    Notification: { maxActions: 2 },
    addEventListener: (type, fn) => listeners.set(type, fn),
    registration: { scope: "https://regardless.test/", showNotification: show },
    clients: { matchAll: async () => [], openWindow: open },
  };
  runInNewContext(readFileSync(pathname, "utf8"), { self, URL });
  async function event(type, data) {
    let promise;
    listeners.get(type)({
      ...data,
      waitUntil: (p) => {
        promise = p;
      },
    });
    await promise;
  }
  return { show, open, event };
}
test("uses only approved images and navigates with actions, never posting data", async () => {
  const w = worker(),
    payload = {
      title: "Forecast changed",
      path: "/ask.html",
      image: "/pwa-icon-512.png",
      actions: [
        { action: "chart", title: "Forecast", path: "/" },
        { action: "external", title: "Unsafe", path: "//external.test/" },
      ],
    };
  await w.event("push", { data: { text: () => JSON.stringify(payload), json: () => payload } });
  expect(w.show).toHaveBeenCalledWith(
    "Forecast changed",
    expect.objectContaining({
      image: "https://regardless.test/pwa-icon-512.png",
      actions: [{ action: "chart", title: "Forecast" }],
    }),
  );
  const notification = { close: vi.fn(), data: w.show.mock.calls[0][1].data };
  await w.event("notificationclick", { notification, action: "chart" });
  expect(w.open).toHaveBeenCalledWith("https://regardless.test/");
  await w.event("notificationclick", { notification, action: "external" });
  expect(w.open).toHaveBeenLastCalledWith("https://regardless.test/ask.html");
  expect(notification.close).toHaveBeenCalledTimes(2);
});
test("removes unsupported content and rejects malformed or oversized payloads", async () => {
  const w = worker(),
    payload = { title: "Test", path: "https://external.test", image: "/homeAsset/private-secret" };
  await w.event("push", { data: { text: () => JSON.stringify(payload), json: () => payload } });
  expect(w.show.mock.calls[0][1]).not.toHaveProperty("image");
  expect(w.show.mock.calls[0][1].data.path).toBe("/ask.html");
  await w.event("push", { data: { text: () => "x".repeat(2500), json: vi.fn() } });
  await w.event("push", {
    data: {
      text: () => "{",
      json: () => {
        throw Error("bad JSON");
      },
    },
  });
  expect(w.show).toHaveBeenCalledTimes(1);
});
