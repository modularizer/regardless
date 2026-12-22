import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDatePreload } from "./home-date-preload.js";

const scope = ["1940-01-01", "2026-12-31"];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("reads the visible days first, then exactly a week either side, and reuses ready dates", async () => {
  const calls = [],
    loaded = new Set();
  const preload = createDatePreload({
    has: (date) => loaded.has(date),
    load: async (call) => {
      calls.push(call);
      return call.dates;
    },
    data: (dates) => {
      for (const date of dates) loaded.add(date);
    },
  });
  preload.view("2026-12-14", "2026-12-21", ...scope);
  await vi.advanceTimersByTimeAsync(250);
  expect(calls.map(({ count, end, priority }) => [count, end, priority])).toEqual([
    [8, "2026-12-21", "auto"],
    [7, "2026-12-13", "low"],
    [7, "2026-12-28", "low"],
  ]);
  expect(loaded.size).toBe(22);
  preload.view("2026-12-15", "2026-12-22", ...scope);
  await vi.advanceTimersByTimeAsync(130);
  expect(calls.at(-1).dates).toEqual(["2026-12-29"]);
  expect(calls.at(-1).priority).toBe("low");
  preload.pause();
});

it("drops an obsolete request on a quick jump and rejects late delivery across a scope reset", async () => {
  const calls = [],
    accepted = [];
  const preload = createDatePreload({
    has: () => false,
    load: (call, signal) => new Promise((resolve) => calls.push({ call, signal, resolve })),
    data: (reply) => accepted.push(reply),
  });
  preload.view("2026-12-14", "2026-12-21", ...scope);
  await vi.advanceTimersByTimeAsync(1);
  preload.view("2025-01-01", "2025-01-08", ...scope);
  expect(calls[0].signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  calls[0].resolve("old");
  expect(calls.at(-1).call.end).toBe("2025-01-08");
  preload.reset();
  calls[1].resolve("previous place");
  await vi.advanceTimersByTimeAsync(500);
  expect(accepted).toEqual([]);
});

it("preloads only from allowed dates, even when a cold source has no data", async () => {
  const calls = [];
  const window = createDatePreload({
    has: () => false,
    load: async (call) => {
      calls.push(call);
      throw Error("provider unavailable");
    },
  });
  window.view("2020-01-03", "2020-01-06", "2020-01-02", "2020-01-07");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(calls.flatMap((call) => call.dates).sort()).toEqual([
    "2020-01-02",
    "2020-01-03",
    "2020-01-04",
    "2020-01-05",
    "2020-01-06",
    "2020-01-07",
  ]);
});
