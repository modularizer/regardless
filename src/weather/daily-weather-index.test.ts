import { afterEach, expect, it, vi } from "vitest";
import { homePastWeather } from "../answer-tools/home-weather.js";
import { findIndexedSnow, readWeatherDays, saveWeatherDays, snowSearchSeries } from "./daily-weather-index.js";

const pgUrl = process.env.RASTER_TEST_DATABASE_URL;
const pin = () => ({ latitude: +(36+Math.random()).toFixed(4), longitude:-99.1, timezone:"America/Chicago" });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.skipIf(!pgUrl)("normal station ingestion primes an independent threshold search, without upstream access", async () => {
  vi.stubEnv("DATABASE_URL",pgUrl);
  const place = pin();
  const station = "USC" + crypto.randomUUID().slice(0, 8).toUpperCase();
  const now = new Date("2026-12-18T19:00Z");
  const network = vi.fn((request: URL) => {
    if (request.hostname === "mesonet.agron.iastate.edu") return Response.json({ features:[] });
    if (request.pathname.includes("/search/")) return Response.json({ results:[{
      boundingPoints:[{ coordinates:[place.longitude,place.latitude] }],
      stations:[{ id:station,dataTypes:[{id:"SNOW"}] }],
    }] });
    const year = request.searchParams.get("startDate")!.slice(0,4);
    return Response.json([[year+"-02-25",330],[year+"-10-25",254]].map(([DATE,SNOW])=>({
      DATE,SNOW,STATION:station,LATITUDE:place.latitude,LONGITUDE:place.longitude,
    })));
  });
  vi.stubGlobal("fetch",network);
  for (const end of ["2026-12-17","2025-12-31"]) {
    await homePastWeather({...place, observationSource:"station", dailyArchive:"snow", stormReports:"1", end},now);
  }
  const count=network.mock.calls.length;
  expect(count).toBeGreaterThan(0);
  const search = { ...place, from:"1940-01-01",end:"2026-12-17",snowUnit:"in" };
  for (const [snowFind,snowAmount,date] of [["gt","12","2026-02-25"],["gte","10","2026-10-25"],["gt","10","2026-02-25"]]) {
    const reply = await homePastWeather({...search,snowFind,snowAmount},now);
    expect("indexedSnow" in reply && reply.indexedSnow).toMatchObject({coveredFrom:"2025-01-01",days:[{date}]});
  }
  expect(network).toHaveBeenCalledTimes(count);
  expect(await findIndexedSnow(place,"1940-01-01","2026-12-17",500,"cm",false)).toMatchObject({
    days:[],coveredFrom:"2025-01-01",newerUsable:4,
  });
},15_000);

it.skipIf(!pgUrl)("never returns an older match across an unchecked newer year; retains normalized wind and temperatures", async () => {
  vi.stubEnv("DATABASE_URL",pgUrl);
  const place = pin();
  const row = { date:"2021-02-01",kind:"station",snowfallCm:40,windKmh:20,gustKmh:45,high:2,low:-8 };
  await saveWeatherDays(place,snowSearchSeries,"2021-01-01","2021-12-31",null,[row]);
  expect(await findIndexedSnow(place,"2020-01-01","2022-12-31",12,"in",false)).toMatchObject({
    coveredFrom:"2023-01-01",days:[],
  });
  expect(await readWeatherDays(place,snowSearchSeries,"2021-01-01","2021-02-01")).toEqual([row]);
  await saveWeatherDays(place,"station:temperature:high:v1","2021-01-01","2021-12-31",null,[row]);
  await saveWeatherDays(place,"station:precip:rain:v1","2021-01-01","2021-12-31",null,[{ ...row, rainMm:25.4 }]);
  const now = new Date("2026-12-18T19:00Z");
  const base = { ...place, from:"2020-01-01",end:"2021-12-31",dailyFind:"gte" };
  expect(await homePastWeather({...base,dailyMetric:"high",dailyAmount:"35.6",dailyUnit:"f"},now)).toMatchObject({
    indexedDaily:{days:[row]},
  });
  expect(await homePastWeather({...base,dailyMetric:"rain",dailyAmount:"1",dailyUnit:"in"},now)).toMatchObject({
    indexedDaily:{days:[{date:row.date,rainMm:25.4}]},
  });
  expect(await findIndexedSnow(place,"2020-01-01","2021-12-31",12,"in",false)).toMatchObject({
    coveredFrom:"2021-01-01",days:[row],
  });
});
