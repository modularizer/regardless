import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../storage/database.js";
import type { Publisher } from "../weather/public-pages/types.js";
import { automaticPageForecast, collectPublicForecastPages } from "./default-page-forecasts.js";

const edge = vi.hoisted(() => ({ get: vi.fn(), latest: vi.fn(), history: vi.fn(), queue: vi.fn() }));
vi.mock("../weather/provider-archive.js", () => ({
  getArchivedProviderResponse: edge.latest,
  getProviderCapturesByDate: edge.history,
}));
vi.mock("../weather/upstream.js", () => ({
  getSource: edge.get,
  sourceURL: (url: string) => new URL(url),
  ProviderHttpError: class extends Error {
    constructor(
      _host: string,
      readonly status: number,
    ) {
      super();
    }
  },
}));
vi.mock("./public-page-repair-queue.js", () => ({ queuePublicPageRepair: edge.queue }));
vi.mock("./home-weather-gov.js", () => ({ publisherCondition: () => "rain" }));

const db = {} as Database;
const now = new Date("2026-12-18T18:00:00Z");
const place = { latitude: 10, longitude: 15, timezone: "UTC" };
const page = "<html><title>Daily forecast</title><p>Provider HTML</p></html>";
const makePublisher = (id: string, broken = false): Publisher => ({
  id,
  label: id,
  host: id + ".example",
  adapterFile: "fixture.ts",
  page: () => new URL("https://" + id + ".example/forecast"),
  parse: (_html, _place, at) =>
    broken ? null : { rows: [{ date: new Date(+at + 86_400_000).toISOString().slice(0, 10), high: 8, low: 1 }] },
});

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("default webpage collection", () => {
  it("discovers successful routine parsers without invoking recovery", async () => {
    edge.get.mockResolvedValue({ body: page, contentType: "text/html", retrievedAt: now.toISOString() });
    const publishers = ["fixture-a", "fixture-b", "fixture-c", "fixture-d"].map((id) => makePublisher(id));
    const ready = await collectPublicForecastPages(db, place, now, publishers);
    expect(edge.get).toHaveBeenCalledTimes(4);
    expect(ready.map((item) => item.state)).toEqual(["ready", "ready", "ready", "ready"]);
    expect(edge.queue).not.toHaveBeenCalled();
  });

  it("queues recovery only for readable HTML, not a failed fetch or a JSON response", async () => {
    const { ProviderHttpError } = await import("../weather/upstream.js");
    edge.get.mockImplementation(async (url: URL) => {
      if (url.hostname.startsWith("denied")) throw new ProviderHttpError(url.hostname, 403);
      return {
        body: page,
        contentType: url.hostname.startsWith("json") ? "application/json" : "text/html",
        retrievedAt: now.toISOString(),
      };
    });
    edge.queue.mockResolvedValue(true);
    const results = await collectPublicForecastPages(db, place, now, [
      makePublisher("layout", true),
      makePublisher("denied", true),
      makePublisher("json", true),
    ]);
    expect(results.map((result) => result.recoveryQueued ?? false)).toEqual([true, false, false]);
    expect(edge.queue).toHaveBeenCalledTimes(1);
  });

  it("replays dates from the archived receipt and does not manufacture hourly or observed rows", async () => {
    const publisher = makePublisher("replay");
    const stamp = "2026-12-17T18:00:00Z";
    edge.history.mockResolvedValue([{ body: new TextEncoder().encode(page), retrievedAt: stamp }]);
    const result = await automaticPageForecast(db, { ...place, forecastSource: "site-public-replay" }, true, now, [publisher]);
    expect(edge.get).not.toHaveBeenCalled();
    expect(result.forecasts?.[0]?.days).toMatchObject([{ date: "2026-12-18", capturedAt: stamp, snowfallCm: null }]);
    expect(result.actuals).toEqual([]);
  });
});
