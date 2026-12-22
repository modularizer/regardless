import { expect, it } from "vitest";
import { homeForecastKey, raceHomeForecast } from "./home-forecast-cache.js";

const today = "2026-12-20";
const forecast = (high, suffix = "18") => ({ days: [{ date: today, high }], retrievedAt: today + "T" + suffix + ":00:00Z" });
const deferred = () => {
  let resolve, reject;
  const reply = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { reply, resolve, reject };
};

it("uses exact place/source/elevation inputs but does not include names or credentials", () => {
  const place = { latitude: 45, longitude: -121, timezone: "UTC" };
  const key = homeForecastKey({ ...place, name: "private name", token: "not a weather field" }, "auto");
  expect(key).toBe(homeForecastKey(place, "auto"));
  expect(key).not.toBe(homeForecastKey(place, "auto", 200));
  expect(key).not.toBe(homeForecastKey(place, "blend"));
});

it("paints the saved forecast while networking is pending, then replaces it", async () => {
  const network = deferred(),
    rendered = [],
    writes = [];
  const pending = raceHomeForecast({
    today,
    read: async () => forecast(2),
    refresh: () => network.reply,
    using: () => true,
    apply: (value) => rendered.push(value),
    save: (value) => writes.push(value),
  });
  await Promise.resolve();
  expect(rendered).toEqual([{ ...forecast(2), stale: true }]);
  network.resolve(forecast(8));
  await pending;
  expect(rendered.at(-1)).toEqual(forecast(8));
  expect(writes).toEqual([forecast(8)]);
});

it("does not let a slow cache clobber fresh data or a previous place paint", async () => {
  const local = deferred(),
    rendered = [];
  await raceHomeForecast({
    today,
    read: () => local.reply,
    refresh: async () => forecast(8),
    using: () => true,
    apply: (value) => rendered.push(value),
  });
  local.resolve(forecast(2));
  await Promise.resolve();
  expect(rendered).toEqual([forecast(8)]);
  await raceHomeForecast({
    today,
    read: async () => forecast(2),
    refresh: async () => forecast(9),
    using: () => false,
    apply: (value) => rendered.push(value),
  });
  expect(rendered).toEqual([forecast(8)]);
});

it("keeps newer local fallback when the server returns an older saved snapshot", async () => {
  const rendered = [];
  await raceHomeForecast({
    today,
    read: async () => forecast(2, "20"),
    refresh: async () => ({ ...forecast(8, "18"), stale: true }),
    using: () => true,
    apply: (value) => rendered.push(value),
  });
  expect(rendered).toEqual([{ ...forecast(2, "20"), stale: true }]);
});
