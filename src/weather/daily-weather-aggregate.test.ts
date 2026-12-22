import { afterEach, expect, it, vi } from "vitest";
import { homePastWeather } from "../answer-tools/home-weather.js";
import { saveWeatherDays, measuredDailySnowSeries, parseDailyAggregate, runDailyAggregate } from "./daily-weather-index.js";

const db = process.env.RASTER_TEST_DATABASE_URL;
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it.skipIf(!db)("backfills only missing source buckets, then sums, finds extrema, and counts joint days in Postgres",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place = { latitude:+(30+Math.random()).toFixed(4),longitude:-75.5,timezone:"America/New_York" };
  const from = "2025-01-01", until = "2025-12-31", now = new Date("2026-12-18T19:00Z");
  const rain = [ {date:"2025-01-01",rainMm:6.35,distanceKm:1}, {date:"2025-01-01",rainMm:100,distanceKm:12},
    {date:"2025-01-02",rainMm:15,distanceKm:1}, {date:"2025-01-03",rainMm:0,distanceKm:1} ];
  await saveWeatherDays(place,"station:precip:rain:v1",from,until,null,rain);
  await saveWeatherDays(place,"station:temperature:high:v1",from,until,null,[{date:"2025-01-01",high:21},{date:"2025-01-02",high:30,source:"Fixture high station"}]);
  const station = "USC" + crypto.randomUUID().slice(0,8).toUpperCase();
  const net = vi.fn((url:URL)=>{
    expect(url.searchParams.get("dataTypes")).toBe("WSF2");
    if (url.pathname.includes("/search/")) return Response.json({results:[{
      boundingPoints:[{coordinates:[place.longitude,place.latitude]}],stations:[{id:station,dataTypes:[{id:"WSF2"}]}],
    }]});
    expect(url.searchParams.get("units")).toBe("standard");
    return Response.json([20,12,4].map((WSF2,i)=>({
      STATION:station,DATE:"2025-01-0"+(i+1),WSF2, LATITUDE:place.latitude,LONGITUDE:place.longitude,
    })));
  });
  vi.stubGlobal("fetch",net);
  const run = (options:Record<string,unknown>) => homePastWeather({ ...place,
    dailyAggregate:JSON.stringify({from,until,estimate:false,...options}) },now);
  expect(await run({operation:"sum",field:"rain"})).toMatchObject({dailyAggregate:{value:21.35,comparable:3,days:365,unfilled:0}});
  expect(await run({operation:"max",field:"high"})).toMatchObject({dailyAggregate:{value:30,date:"2025-01-02",source:"Fixture high station",comparable:2}});
  expect(net).not.toHaveBeenCalled();

  const wind = {field:"wind",op:"gt",amount:10,unit:"mph"};
  const wet = {field:"rain",op:"gt",amount:.25,unit:"in"};
  expect(await run({operation:"count",groups:[[wind,wet]]})).toMatchObject({dailyAggregate:{value:1,comparable:3,unfilled:0}});
  expect(net.mock.calls.length).toBeGreaterThan(0);
  const calls = net.mock.calls.length;
  expect(await run({operation:"count",groups:[[wind],[wet]]})).toMatchObject({dailyAggregate:{value:2,comparable:3}});
  expect(net).toHaveBeenCalledTimes(calls);
  await expect(run({operation:"count",groups:[[{...wind,field:"wind; SELECT 1"}]]})).rejects.toThrow("supported daily statistic");
},15_000);

it.skipIf(!db)("ranks annual totals once, charts missing versus measured zero, and finds a complete rolling week",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place = { latitude:+(31+Math.random()).toFixed(4),longitude:-75.51,timezone:"America/New_York" };
  const net=vi.fn(()=>{throw new Error("warm rankings must not fetch upstream");});
  vi.stubGlobal("fetch",net);
  const source=measuredDailySnowSeries;
  await saveWeatherDays(place,source,"2023-01-01","2023-12-31",null,[{date:"2023-12-10",snowfallCm:30}]);
  await saveWeatherDays(place,source,"2024-01-01","2024-12-31",null,[
    ...Array.from({length:7},(_,i)=>({date:"2024-02-"+String(i+23),snowfallCm:i===4?10:5})),
    {date:"2024-03-01",snowfallCm:0},
    {date:"2024-05-15",snowfallCm:15,reportKind:"storm"},
  ]);
  const now=new Date("2026-12-18T19:00Z");
  const plan={ operation:"sum",field:"snow",rankYears:true,from:"2023-01-01",until:"2024-12-31",estimate:false };
  const run=(row:Record<string,unknown>)=>homePastWeather({...place,dailyAggregate:JSON.stringify(row)},now);
  const result=await run(plan);
  expect(result).toMatchObject({dailyAggregate:{value:40,comparable:9,days:731,unfilled:0,annual:{
    year:2024,yearComparable:8,yearsWithData:2,ties:1,week:{start:"2024-02-23",end:"2024-02-29",date:"2024-02-27",value:40},
  }}});
  expect(result.dailyAggregate?.annual?.months.slice(0,3)).toEqual([
    {month:1,value:null,comparable:0,days:31,date:null},
    {month:2,value:40,comparable:7,days:29,date:"2024-02-27"},
    {month:3,value:0,comparable:1,days:31,date:"2024-03-01"},
  ]);
  expect(net).not.toHaveBeenCalled();
  await expect(run({...plan,from:"2023-02-01"})).rejects.toThrow("supported daily statistic");
});

it.skipIf(!db)("ranks both three- and seven-day spells from the same indexed days and never bridges gaps",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(32+Math.random()).toFixed(4),longitude:-75.51,timezone:"America/New_York"};
  const now=new Date("2026-12-18T19:00Z");
  const net=vi.fn(()=>{throw new Error("warm spells must be database-only");});
  vi.stubGlobal("fetch",net);
  const from="2025-01-01",until="2025-12-31";
  await saveWeatherDays(place,"station:temperature:high:v1",from,until,null,[
    {date:"2025-06-16",high:39},{date:"2025-06-17",high:44},{date:"2025-06-18",high:40},
    {date:"2025-07-01",high:80},{date:"2025-07-03",high:80},{date:"2025-07-05",high:80},
    ...[34,35,36,38,36,35,34].map((high,i)=>({date:"2025-08-0"+(i+1),high})),
  ]);
  const plan={operation:"max",field:"high",from,until,rollingDays:3,estimate:false};
  const run=(row:Record<string,unknown>)=>homePastWeather({...place,dailyAggregate:JSON.stringify(row)},now);
  expect(await run(plan)).toMatchObject({dailyAggregate:{value:41,days:365,comparable:13,unfilled:0,
    spell:{date:"2025-06-17",start:"2025-06-16",end:"2025-06-18",peak:44,span:3,
      readings:[{date:"2025-06-16",value:39},{date:"2025-06-17",value:44},{date:"2025-06-18",value:40}]},
    alternative:{date:"2025-08-04",start:"2025-08-01",end:"2025-08-07",peak:38,span:7},
  }});
  await expect(run({...plan,rollingDays:"3; SELECT 1"})).rejects.toThrow("supported daily statistic");
  expect(net).not.toHaveBeenCalled();
});

it.skipIf(!db)("compares warm nights separately and labels high-low midpoint data",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(33+Math.random()).toFixed(4),longitude:-75.51,timezone:"America/New_York"};
  const from="2025-01-01",until="2025-12-31";
  const net=vi.fn(()=>{throw new Error("covered year shouldn't fetch");});
  vi.stubGlobal("fetch",net);
  const highs=[40,41,42,35,36,37,29], lows=[10,11,12,22,23,24,25];
  const data=(key:"high"|"low",readings:number[])=>readings.map((v,i)=>({date:"2025-07-0"+(i+1),[key]:v}));
  await saveWeatherDays(place,"station:temperature:high:v1",from,until,null,data("high",highs));
  await saveWeatherDays(place,"station:temperature:low:v1",from,until,null,data("low",lows));
  const plan={operation:"max",rollingDays:3,from,until,estimate:false};
  const run=(field:string)=>homePastWeather({...place,dailyAggregate:JSON.stringify({...plan,field})},new Date("2026-12-18T19:00Z"));
  expect(await run("high")).toMatchObject({dailyAggregate:{value:41,spell:{start:"2025-07-01",end:"2025-07-03"}}});
  expect(await run("low")).toMatchObject({dailyAggregate:{value:24,spell:{start:"2025-07-05",end:"2025-07-07"}}});
  expect(await run("midpoint")).toMatchObject({dailyAggregate:{value:29.5,spell:{start:"2025-07-04",end:"2025-07-06"}}});
  expect(net).not.toHaveBeenCalled();
});

it.skipIf(!db)("fills separated uncovered ERA5 year blocks, stores them, and reopens without a provider request",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(34+Math.random()).toFixed(4),longitude:-75.51,timezone:"America/New_York"};
  const from="2020-01-01",until="2025-12-31",plan={operation:"max",field:"high",estimate:true,rollingDays:3,from,until};
  const historic={date:"2022-06-12",kind:"estimate",high:35};
  await saveWeatherDays(place,"estimate:era5:v1","2022-01-01","2022-12-31",null,[historic]);
  const net=vi.fn((url:URL)=>{
    expect(url.hostname).toBe("archive-api.open-meteo.com");
    const a=url.searchParams.get("start_date")!, b=url.searchParams.get("end_date")!;
    expect(b<"2022-01-01" || a>"2022-12-31").toBe(true);
    const stamps=Array.from({length:Math.round((Date.parse(b)-Date.parse(a))/86_400_000)+1},(_,i)=>
      new Date(Date.parse(a)+86_400_000*i).toISOString().slice(0,10));
    const daily={time:stamps,...Object.fromEntries(url.searchParams.get("daily")!.split(",").map(key=>[key,stamps.map(()=>
      key==="temperature_2m_max"?33:key==="temperature_2m_min"?20:0)]))};
    return Response.json({daily});
  });
  vi.stubGlobal("fetch",net);
  const run=()=>homePastWeather({...place,dailyAggregate:JSON.stringify(plan)},new Date("2026-12-18T19:00Z"));
  expect(await run()).toMatchObject({dailyAggregate:{value:33,unfilled:0,measured:false}});
  expect(net).toHaveBeenCalledTimes(2);
  expect(await run()).toMatchObject({dailyAggregate:{value:33,unfilled:0}});
  expect(net).toHaveBeenCalledTimes(2);
});

it.skipIf(!db)("groups daily statistics by month of year and never invents a value for an empty month",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(39+Math.random()).toFixed(5),longitude:-71.5,timezone:"America/New_York"};
  await saveWeatherDays(place,"station:temperature:high:v1","2024-01-01","2025-12-31",null,[
    {date:"2024-01-02",high:10}, {date:"2025-01-03",high:22}, {date:"2025-02-06",high:16},
  ]);
  const average=parseDailyAggregate(JSON.stringify({operation:"avg",field:"high",monthOfYear:true,estimate:false,
    from:"2024-01-01",until:"2025-12-31"}),"2026-01-01")!;
  const result=await runDailyAggregate(place,average);
  expect(result).toMatchObject({first:"2024-01-02",last:"2025-02-06",comparable:3,monthRows:[
    {month:1,value:16,comparable:2},{month:2,value:16,comparable:1},
  ]});
  expect((await runDailyAggregate(place,{...average,operation:"max"})).monthRows?.[0]).toMatchObject({month:1,value:22});
});

it.skipIf(!db)("fills daily snowfall even when the separate storm-report feed is unavailable",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:+(34+Math.random()).toFixed(4),longitude:-75.51,timezone:"America/New_York"};
  const station="USC"+crypto.randomUUID().slice(0,8).toUpperCase();
  const net=vi.fn((url:URL)=>{
    if (url.pathname.includes("lsr.geojson")) throw new Error("Storm reports are offline");
    expect(url.searchParams.get("dataTypes")).toBe("SNOW");
    if (url.pathname.includes("/search/")) return Response.json({results:[{
      boundingPoints:[{coordinates:[place.longitude,place.latitude]}],stations:[{id:station,dataTypes:[{id:"SNOW"}]}],
    }]});
    return Response.json([0,26].map((SNOW,i)=>({
      STATION:station,DATE:"2025-01-0"+(i+1),SNOW,LATITUDE:place.latitude,LONGITUDE:place.longitude,
    })));
  });
  vi.stubGlobal("fetch",net);
  const query={ ...place,dailyAggregate:JSON.stringify({operation:"count",estimate:false,
    from:"2025-01-01",until:"2025-01-03",groups:[[{field:"snow",op:"gte",amount:1,unit:"in"}]]}) };
  const now=new Date("2026-12-18T19:00Z");
  expect(await homePastWeather(query,now)).toMatchObject({dailyAggregate:{value:1,comparable:2,days:3,unfilled:0}});
  expect(net.mock.calls.some(([url])=>url.pathname.includes("lsr.geojson"))).toBe(false);
  const requests=net.mock.calls.length;
  expect(await homePastWeather(query,now)).toMatchObject({dailyAggregate:{value:1,comparable:2}});
  expect(net).toHaveBeenCalledTimes(requests);
},15_000);
