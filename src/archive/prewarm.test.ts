import { expect, it, vi } from "vitest";
const reads = vi.hoisted(() => ({
  weather: vi.fn(), places: vi.fn(), lock: vi.fn(), release: vi.fn(), resolve: vi.fn(),
}));
vi.mock("../answer-tools/home-weather.js", () => ({ homePastWeather: reads.weather }));
vi.mock("../weather/location.js", () => ({ resolvePoint: reads.resolve }));
vi.mock("../weather/provider-archive.js", () => ({ providerDatabase: () => ({ pool: { connect: async () => ({
  query: reads.lock, release: reads.release, on() {}, off() {},
}) } }) }));
vi.mock("./configured-places.js", () => ({ configuredCollectionPlaces: reads.places }));
import { historyPrewarmJobs, recordPrewarmAttempt, requestHistoryWarm, startHistoryPrewarm } from "./prewarm.js";

it("warms newest calendar-year buckets first, including station and estimated records", () => {
  const places = [{ latitude: 3, longitude: 1, timezone: "UTC" }, { latitude: 4, longitude: 3, timezone: "America/Los_Angeles" }];
  const jobs = Array.from(historyPrewarmJobs(places, new Date("2025-01-02T01:00:00Z")));
  expect(jobs[0]!.input).toMatchObject({ end: "2025-01-01", count: 1, observationSource: "station", dailyArchive: "snow", stormReports: "1" });
  expect(jobs.find(job => job.kind === "snow" && job.input.latitude === 4)?.input).toMatchObject({ end: "2024-12-31", count: 366 });
  expect(jobs.find(job => job.kind === "estimate")?.input).toMatchObject({ observationSource: "era5", historyIndex: "1", searchDetails: "1" });
  expect(jobs.at(-1)?.end).toBe("1940-12-31");
  expect([...historyPrewarmJobs([], new Date())]).toEqual([]);
});

it("does not advance a partial year and only refreshes a completed recent bucket", () => {
  const previous = recordPrewarmAttempt(undefined, 0, false, false);
  expect(previous).toEqual({ retryAt: 60_000, failures: 1 });
  expect(recordPrewarmAttempt(previous, 60_000, false, false)).toEqual({ retryAt: 180_000, failures: 2 });
  expect(recordPrewarmAttempt(previous, 0, false, true).retryAt).toBe(Infinity);
  expect(recordPrewarmAttempt(previous, 0, true, true).retryAt).toBe(6 * 60 * 60_000);
});

it("starts in the background only for a configured watch file and runs the shared station search under a lock", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2025-05-01T12:00:00Z"));
  vi.stubEnv("DATABASE_URL", "test");
  vi.stubEnv("REGARDLESS_PREWARM_HISTORY", "1");
  vi.stubEnv("REGARDLESS_COLLECTION_WATCH_FILE", "");
  try {
    startHistoryPrewarm();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads.places).not.toHaveBeenCalled();
    reads.places.mockResolvedValue({ status: "ready", places: [{ latitude: 3, longitude: 1, timezone: "UTC" }] });
    reads.weather.mockResolvedValue({ days: [] });
    reads.lock.mockResolvedValue({ rows: [{ mine: true }] });
    startHistoryPrewarm("/configured/watch.json");
    expect(reads.weather).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reads.places).toHaveBeenCalledWith("/configured/watch.json");
    expect(reads.weather).toHaveBeenCalledOnce();
    expect(reads.weather.mock.calls[0]?.[0]).toMatchObject({ dailyArchive: "snow", stormReports: "1", end: "2025-04-30" });
    expect(reads.resolve).not.toHaveBeenCalled();
    expect(reads.lock.mock.calls.map(call => call[0])).toEqual([
      "SELECT pg_try_advisory_lock(1819141, 2179982) AS mine", "SELECT pg_advisory_unlock(1819141, 2179982)",
    ]);
    expect(reads.release).toHaveBeenCalledWith(false);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

it("warms modeled history in five-year ranges ahead of individual questions",()=>{
  const place={latitude:3,longitude:1,timezone:"UTC"};
  const batches=Array.from(historyPrewarmJobs([place],new Date("2025-07-02T00:00:00Z"),true)).filter(job=>job.kind==="estimate");
  expect(JSON.parse(String(batches[0]?.input.dailyAggregate))).toMatchObject({from:"2021-01-01",until:"2025-06-25",estimate:true});
  expect(JSON.parse(String(batches.at(-1)?.input.dailyAggregate))).toMatchObject({from:"1940-01-01",until:"1940-12-31"});
});

it("accepts a validated local place for automatic warmup without a watch file",async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2025-07-01T12:00:00Z"));
  vi.stubEnv("DATABASE_URL","test");
  vi.stubEnv("REGARDLESS_PREWARM_HISTORY","1");
  reads.weather.mockClear();
  reads.weather.mockResolvedValue({days:[]});
  reads.lock.mockResolvedValue({rows:[{mine:true}]});
  expect(requestHistoryWarm({latitude:91,longitude:1,timezone:"UTC"})).toBe(false);
  expect(requestHistoryWarm({latitude:9,longitude:1,timezone:"Not/AZone"})).toBe(false);
  expect(requestHistoryWarm({latitude:9,longitude:1,timezone:"UTC"})).toBe(true);
  try {
    startHistoryPrewarm("");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reads.weather).toHaveBeenCalledTimes(1);
    expect(reads.weather.mock.calls[0]?.[0]).toMatchObject({latitude:9,longitude:1,timezone:"UTC"});
  } finally {
    vi.useRealTimers(); vi.unstubAllEnvs();
  }
});

it("prioritizes only the requested station metrics and groups adjacent estimate gaps",async()=>{
  const {sqlHistoryPrewarmJobs}=await import("./prewarm.js");
  const place={latitude:44.05,longitude:-121.3,timezone:"America/Los_Angeles"};
  const jobs=sqlHistoryPrewarmJobs(place,[
    {field:"high",from:"1970-01-01",until:"1970-12-31",estimate:false},
    {field:"low",from:"1970-01-01",until:"1970-12-31",estimate:false},
    {field:"high",from:"1972-01-01",until:"1972-12-31",estimate:true},
    {field:"high",from:"1971-01-01",until:"1971-12-31",estimate:true},
  ],new Date("2026-12-18T20:00:00Z"));
  expect(jobs.map(job=>job.kind)).toEqual(["high","low","estimate"]);
  expect(jobs[0].input).toMatchObject({end:"1970-12-31",count:365,temperatureArchive:"high"});
  expect(JSON.parse(String(jobs[2].input.dailyAggregate))).toMatchObject({from:"1971-01-01",until:"1972-12-31",estimate:true});
});
