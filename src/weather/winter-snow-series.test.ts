import { afterEach,expect,it,vi } from "vitest";
import { parseDailyAggregate,runDailyAggregate,saveWeatherDays,measuredDailySnowSeries } from "./daily-weather-index.js";
const db=process.env.RASTER_TEST_DATABASE_URL;
const plan=(extra:Record<string,unknown>={})=>parseDailyAggregate(JSON.stringify({
  operation:"sum",field:"snow",estimate:false,winterSeries:true,from:"2022-12-01",until:"2025-02-28",...extra
}),"2026-12-17");
afterEach(()=>vi.unstubAllEnvs());

it("bounds grouping to whole winters and snow-only aggregation",()=>{
  expect(plan()).toMatchObject({winterSeries:true,from:"2022-12-01",until:"2025-02-28"});
  expect(plan({field:"rain"})).toBeNull();
  expect(plan({until:"2024-02-28"})).toBeNull();
  expect(plan({until:"2024-02-29"})).not.toBeNull();
  expect(plan({from:"2022-01-01"})).toBeNull();
  expect(plan({from:"1976-12-01",until:"2026-02-28"})).toMatchObject({winterSeries:true});
});

it.skipIf(!db)("groups December and February into one winter and separates true zero from missing winters",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(33+Math.random()).toFixed(5),longitude:-75.514,timezone:"America/New_York"};
  await saveWeatherDays(place,measuredDailySnowSeries,"2023-01-01","2023-12-31",null,[
    {date:"2023-02-18",snowfallCm:0},
    {date:"2023-05-01",snowfallCm:99},
    {date:"2023-12-11",snowfallCm:3},
  ]);
  await saveWeatherDays(place,measuredDailySnowSeries,"2024-01-01","2024-12-31",null,[
    {date:"2024-02-29",snowfallCm:8,distanceKm:1},
    {date:"2024-02-29",snowfallCm:50,distanceKm:99},
    {date:"2024-03-01",snowfallCm:25},
    {date:"2024-12-31",snowfallCm:21,reportKind:"storm"},
  ]);
  const data=await runDailyAggregate(place,plan()!);
  expect(data).toMatchObject({measured:true,value:11,comparable:3,days:271,winterRows:[
    {from:"2022-12-01",until:"2023-02-28",days:90,comparable:1,snowDays:0,snowCm:0,peakDay:null},
    {from:"2023-12-01",until:"2024-02-29",days:91,comparable:2,snowDays:2,snowCm:11,peakDay:"2024-02-29"},
    {from:"2024-12-01",until:"2025-02-28",days:90,comparable:0,snowDays:null,snowCm:null,peakDay:null},
  ]});
  const fifty=await runDailyAggregate(place,plan({from:"1976-12-01",until:"2026-02-28"})!);
  expect(fifty?.winterRows).toHaveLength(50);
  expect(fifty?.winterRows?.[0]).toMatchObject({from:"1976-12-01",until:"1977-02-28",snowDays:null});
  expect(fifty?.winterRows?.[49]).toMatchObject({from:"2025-12-01",until:"2026-02-28",snowDays:null});
  expect(fifty?.winterRows?.slice(46,48).map(row=>row.snowDays)).toEqual([0,2]);
},15_000);

it.skipIf(!db)("separates July 31 from August 1 for counts, rankings, and monthly details",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(32+Math.random()).toFixed(5),longitude:-73.514,timezone:"America/New_York"};
  await saveWeatherDays(place,measuredDailySnowSeries,"2023-01-01","2023-12-31",null,[
    {date:"2023-07-31",snowfallCm:99}, {date:"2023-08-01",snowfallCm:5}, {date:"2023-11-09",snowfallCm:7},
  ]);
  await saveWeatherDays(place,measuredDailySnowSeries,"2024-01-01","2024-12-31",null,[
    {date:"2024-02-29",snowfallCm:4}, {date:"2024-07-31",snowfallCm:60}, {date:"2024-08-01",snowfallCm:6},
  ]);
  const boundary={snowYear:true,from:"2023-08-01",until:"2025-07-31"};
  const grouped=await runDailyAggregate(place,plan(boundary)!);
  expect(grouped).toMatchObject({comparable:5,days:731,winterRows:[
    {from:"2023-08-01",until:"2024-07-31",snowDays:4,snowCm:76,days:366},
    {from:"2024-08-01",until:"2025-07-31",snowDays:1,snowCm:6,days:365},
  ]});
  const ranked=await runDailyAggregate(place,plan({...boundary,winterSeries:undefined,rankYears:true})!);
  expect(ranked).toMatchObject({value:76,annual:{year:2023,yearComparable:4}});
  expect(ranked.annual?.months.map(month=>month.month)).toEqual([8,9,10,11,12,1,2,3,4,5,6,7]);
  expect(ranked.annual?.months[6]).toMatchObject({month:2,days:29,value:4});
},15_000);
