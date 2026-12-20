import { beforeEach, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({query:vi.fn(),gaps:vi.fn(),fill:vi.fn(),fillEra:vi.fn(),enqueue:vi.fn()}));
const database=vi.hoisted(()=>({real:null as null | ReturnType<typeof import("../weather/provider-archive.js").providerDatabase>}));
vi.mock("../weather/provider-archive.js",()=>({providerDatabase:()=>database.real ?? {pool:{query:mocks.query}}}));
vi.mock("../weather/daily-weather-index.js",async actual=>({
  ...await actual<typeof import("../weather/daily-weather-index.js")>(),dailyAggregateGaps:mocks.gaps,
}));
vi.mock("../answer-tools/home-weather.js",()=>({fillDailyArchiveGap:mocks.fill,fillEra5AggregateGaps:mocks.fillEra}));
vi.mock("./prewarm.js",()=>({enqueueSqlHistoryGaps:mocks.enqueue}));
import { prepareArchiveSql } from "./sql-backfill.js";

const place={latitude:44,longitude:-121,timezone:"UTC"};
const now=new Date("2025-02-01T12:00:00Z");
const yesterday="2025-01-31";
const gap={field:"high",from:"2024-12-01",until:"2024-12-31"};
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.query.mockResolvedValue({rows:[{days:12,first:"2024-12-01",last:"2024-12-12"}]});
  mocks.fill.mockResolvedValue({days:[],sourceUnavailable:false});
  mocks.fillEra.mockResolvedValue(0);
  mocks.enqueue.mockImplementation((_,gaps)=>gaps.length>0);
});

it("hydrates only relevant calendar buckets, rechecks the indexed source, and reports observed coverage",async()=>{
  mocks.gaps.mockResolvedValueOnce([gap]).mockResolvedValueOnce([]);
  const reply=await prepareArchiveSql(place,"SELECT avg(high_c) FROM weather_daily","2024-12-01",yesterday,yesterday,now);
  expect(mocks.fill).toHaveBeenCalledExactlyOnceWith(place,"high",gap.from,gap.until,yesterday,now,false);
  expect(mocks.fillEra).not.toHaveBeenCalled();
  expect(mocks.gaps.mock.calls[0]![1].groups.flat().map((item:{field:string})=>item.field)).toEqual(["high"]);
  expect(reply).toEqual({observations:{requestedDays:62,series:{high:{days:12,first:"2024-12-01",last:"2024-12-12"}},uncheckedBuckets:0},
    estimates:undefined,failedAttempts:0,warming:false});
});

it("does not send provider requests for checked annual buckets, even when a station has no days",async()=>{
  mocks.gaps.mockResolvedValueOnce([]);
  mocks.query.mockResolvedValueOnce({rows:[{days:0,first:null,last:null}]});
  const reply=await prepareArchiveSql(place,"SELECT avg(gust_kmh) FROM weather_daily","2024-12-01",yesterday,yesterday,now);
  expect(mocks.fill).not.toHaveBeenCalled();
  expect(reply.observations).toMatchObject({uncheckedBuckets:0,series:{gust:{days:0,first:null,last:null}}});
});

it("limits modeled refresh to published dates and does not substitute a station measurement",async()=>{
  const recent={field:"low",from:"2025-01-01",until:"2025-01-25"};
  const older={field:"low",from:"2024-12-01",until:"2024-12-31"};
  mocks.gaps.mockResolvedValueOnce([recent,older]).mockResolvedValueOnce([]);
  const reply=await prepareArchiveSql(place,"SELECT min(low_c) FROM weather_estimates","2024-12-01",yesterday,yesterday,now);
  expect(mocks.fill).not.toHaveBeenCalled();
  expect(mocks.fillEra).toHaveBeenCalledExactlyOnceWith(place,[{...recent,estimate:true},{...older,estimate:true}],yesterday,now);
  expect(reply.estimates).toMatchObject({publishedThrough:"2025-01-25",uncheckedBuckets:0,requestedDays:56});
  expect(reply.observations).toBeUndefined();
});

it("does not confuse upstream failure with a checked window with no data",async()=>{
  const recent={field:"high",from:"2025-01-01",until:yesterday};
  mocks.gaps.mockResolvedValueOnce([recent]).mockResolvedValueOnce([recent]);
  mocks.fill.mockRejectedValueOnce(new Error("offline"));
  const reply=await prepareArchiveSql(place,"SELECT avg(high_c) FROM weather_daily","2025-01-01",yesterday,yesterday,now);
  expect(reply.failedAttempts).toBe(1);
  expect(reply.observations?.uncheckedBuckets).toBe(1);
  expect(reply.warming).toBe(true);
  expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith(place,[{...recent,estimate:false}],now);
});

it("validates SQL before requesting from a source",async()=>{
  await expect(prepareArchiveSql(place,"DROP TABLE weather_daily","2024-12-01",yesterday,yesterday,now)).rejects.toThrow();
  expect(mocks.gaps).not.toHaveBeenCalled();
});

const fixtureDb=process.env.RASTER_TEST_DATABASE_URL;
it.skipIf(!fixtureDb)("fills a cold SQL range, then runs and repeats the same query over real committed PostgreSQL rows",async()=>{
  const {providerDatabase}=await vi.importActual<typeof import("../weather/provider-archive.js")>("../weather/provider-archive.js");
  const index=await vi.importActual<typeof import("../weather/daily-weather-index.js")>("../weather/daily-weather-index.js");
  const {runArchiveSql}=await import("../weather/archive-sql.js");
  vi.stubEnv("DATABASE_URL",fixtureDb!);
  database.real=providerDatabase();
  const target={...place,latitude:43.984765};
  const start="2023-02-01",end="2023-02-02";
  const sql="SELECT avg(high_c)::float AS high FROM weather_daily";
  mocks.gaps.mockImplementation(index.dailyAggregateGaps);
  mocks.fill.mockImplementation(async()=>{
    const days=[{date:start,high:16},{date:end,high:20}];
    await index.saveWeatherDays(target,"station:temperature:high:v1","2023-01-01","2023-12-31",null,days);
    return {days,sourceUnavailable:false};
  });
  try {
    const cold=await prepareArchiveSql(target,sql,start,end,yesterday,now);
    expect((await runArchiveSql(target,sql,start,end)).rows).toEqual([[18]]);
    expect(cold.observations).toMatchObject({requestedDays:2,uncheckedBuckets:0,series:{high:{days:2,first:start,last:end}}});
    const warm=await prepareArchiveSql(target,sql,start,end,yesterday,now);
    expect(warm).toEqual(cold);
    expect(mocks.fill).toHaveBeenCalledOnce();
  } finally {
    database.real=null;
    vi.unstubAllEnvs();
  }
},10000);
