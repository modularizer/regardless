import { afterEach, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import { getArchivedProviderResponse, providerIdentity, saveProviderResponse } from "./provider-archive.js";
import { providerDateRange } from "./provider-archive-port.js";
import { readOpenMeteoRange } from "./open-meteo-range.js";
import { sourceURL } from "./upstream.js";

const pgUrl = process.env.RASTER_TEST_DATABASE_URL;
const testLat = (44 + Math.random()).toFixed(8);
const day = (n: number) => new Date(Date.UTC(2025, 0, n)).toISOString().slice(0,10);
const url = (start: number, end: number, fields = "temperature_2m_max") => sourceURL("https://archive-api.open-meteo.com/v1/archive", {
  latitude: testLat, longitude:"-121.59173", timezone:"America/Los_Angeles", models:"era5",
  daily:fields, start_date:day(start), end_date:day(end),
});
const body = (first: number, until: number, fields = ["temperature_2m_max"]) => {
  const time = Array.from({length:until-first+1}, (_,i) => day(first+i));
  return JSON.stringify({ daily:{time,...Object.fromEntries(fields.map(field => [field, time.map(date=>Number(date.slice(-2)))]))} });
};
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("keeps provider, timezone, altitude, and aggregation distinct but groups date and field selections", () => {
  const a = url(1, 7);
  expect(providerDateRange(a)?.shape).toBe(providerDateRange(url(2, 8, "rain_sum"))?.shape);
  const changed = new URL(a);
  changed.searchParams.set("timezone","GMT");
  expect(providerDateRange(changed)?.shape).not.toBe(providerDateRange(a)?.shape);
  changed.searchParams.set("secret","do-not-use");
  expect(providerDateRange(changed)).toBeNull();
});

it.skipIf(!pgUrl)("real Postgres reuses expired complete days and fetches only the missing date and field", async () => {
  const db = new Database(pgUrl ?? "");
  vi.stubEnv("DATABASE_URL", pgUrl);
  const seed = url(1,7);
  const expired = new Date("2025-02-02T00:00:00Z").toISOString();
  try {
    await saveProviderResponse(db, seed, {
      body:new TextEncoder().encode(body(1,7)), status:200, retrievedAt:expired,
      expires:+new Date(expired)+1, contentType:"application/json",
    });
    const network = vi.fn((request: URL) => new Response(body(
      Number(request.searchParams.get("start_date")?.slice(-2)),
      Number(request.searchParams.get("end_date")?.slice(-2)),
      request.searchParams.get("daily")!.split(","),
    )));
    vi.stubGlobal("fetch",network);
    expect((await readOpenMeteoRange(url(2,8),60_000)).daily).toMatchObject({
      time:[2,3,4,5,6,7,8].map(day), temperature_2m_max:[2,3,4,5,6,7,8],
    });
    expect(network.mock.calls.map(([fetch]) => fetch.href)).toEqual([url(8,8).href]);
    expect(await getArchivedProviderResponse(db,url(8,8))).not.toBeNull();
    await readOpenMeteoRange(url(4,7),60_000);
    expect(network).toHaveBeenCalledTimes(1);

    expect((await readOpenMeteoRange(url(2,8,"temperature_2m_max,rain_sum"),60_000)).daily).toMatchObject({
      temperature_2m_max:[2,3,4,5,6,7,8], rain_sum:[2,3,4,5,6,7,8],
    });
    expect(network.mock.calls.map(([fetch]) => fetch.href)).toEqual([url(8,8).href,url(2,8,"rain_sum").href]);
  } finally { await db.close(); }
});

it.skipIf(!pgUrl)("refuses to serve a missing day if the DB rejects its raw receipt", async () => {
  const db = new Database(pgUrl ?? "");
  vi.stubEnv("DATABASE_URL", pgUrl);
  const needed = url(19,19);
  const key = (await providerIdentity(needed)).key;
  try {
    await db.pool.query(`ALTER TABLE provider_response_receipts ADD CONSTRAINT range_gap_test_reject CHECK (request_key <> '${key}')`);
    vi.stubGlobal("fetch",vi.fn(() => new Response(body(19,19))));
    await expect(readOpenMeteoRange(needed,60_000)).rejects.toThrow("Weather archive unavailable");
    expect(await getArchivedProviderResponse(db,needed)).toBeNull();
  } finally {
    await db.pool.query("ALTER TABLE provider_response_receipts DROP CONSTRAINT IF EXISTS range_gap_test_reject");
    await db.close();
  }
});

it.skipIf(!pgUrl)("reuses full UTC forecast days and queues concurrent overlapping readers until commit", async () => {
  vi.stubEnv("DATABASE_URL", pgUrl);
  const hourly = (a: number,b: number) => sourceURL("https://previous-runs-api.open-meteo.com/v1/forecast", {
    latitude:testLat, longitude:"-121.59173", timezone:"GMT", models:"gfs_seamless",
    hourly:"temperature_2m_previous_day2", start_date:day(a), end_date:day(b),
  });
  const network = vi.fn(async (request: URL) => {
    const time: string[] = [];
    for (let date=Number(request.searchParams.get("start_date")?.slice(-2)); date<=Number(request.searchParams.get("end_date")?.slice(-2)); date++) {
      for(let hour=0;hour<24;hour++) time.push(day(date)+"T"+String(hour).padStart(2,"0")+":00");
    }
    await new Promise(resolve=>setTimeout(resolve,25));
    return new Response(JSON.stringify({hourly:{time,temperature_2m_previous_day2:time.map(stamp=>Number(stamp.slice(8,10)))}}));
  });
  vi.stubGlobal("fetch", network);
  const [first, second] = await Promise.all([
    readOpenMeteoRange(hourly(2,4),60_000), readOpenMeteoRange(hourly(3,5),60_000),
  ]);
  expect(network.mock.calls.map(([request])=>request.href)).toEqual([hourly(2,4).href,hourly(5,5).href]);
  expect(first.hourly).toMatchObject({time:expect.arrayContaining(["2025-01-04T23:00"])});
  expect(second.hourly).toMatchObject({time:expect.arrayContaining(["2025-01-03T00:00","2025-01-05T23:00"])});
  expect((second.hourly as {time:string[]}).time).toHaveLength(72);
});

it.skipIf(!pgUrl)("allows a settled report to reuse an expired exact receipt without changing live freshness", async () => {
  const db = new Database(pgUrl ?? "");
  vi.stubEnv("DATABASE_URL", pgUrl);
  const reports = sourceURL("https://mesonet.agron.iastate.edu/geojson/lsr.geojson", {
    sts:"2019-02-25T00:00Z", ets:"2019-02-26T00:00Z", north:testLat,
  });
  const served = '{"type":"FeatureCollection","features":[]}';
  try {
    await saveProviderResponse(db, reports, { body:new TextEncoder().encode(served), status:200,
      contentType:"application/json", retrievedAt:"2025-01-01T00:00:00Z", expires:Date.parse("2025-01-01T00:00:01Z") });
    const network = vi.fn(() => new Response('{"fresh":true}'));
    vi.stubGlobal("fetch",network);
    const { getSource } = await import("./upstream.js");
    expect((await getSource(reports,1000,{settledArchive:true})).body).toBe(served);
    expect(network).not.toHaveBeenCalled();
    expect((await getSource(reports,1000)).body).toBe('{"fresh":true}');
    expect(network).toHaveBeenCalledTimes(1);
  } finally { await db.close(); }
});
