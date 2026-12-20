import { expect, it, vi } from "vitest";
import { localWeatherStatistics, parseWeatherStatistics, scoreWeatherStatistics, statisticsBlocks, runWeatherStatistics } from "./weather-statistics.js";
const today = "2026-12-18", dates = ["2026-12-10","2026-12-11","2026-12-17"];
it("uses report dates and comparable forecasts from the requested lead, never conflating thunder and lightning", async () => {
  const intent = localWeatherStatistics("on days with observed lighting, what percent of the time was it in the forecast two days ahead of time", today);
  expect(intent.path).toBe("/stats/observed-lightning/forecast-lightning/2-days-out/past");
  const query = parseWeatherStatistics(intent.path,today);
  expect(query).toMatchObject({ lead:2, count:365, until:"2026-12-17" });
  expect(statisticsBlocks(dates)).toHaveLength(1);
  const forecastDays = new Map([
    [dates[0], { date:dates[0], recap:{ thunderstormPresent:true } }],
    [dates[1], { date:dates[1], recap:{ thunderstormPresent:false } }],
    [dates[2], { date:dates[2], recap:{ condition:"thunder", thunderstormPresent:null } }],
  ]);
  const expected={ reported:3, exact:{ hits:0, compared:0, percent:null }, thunder:{ hits:1, compared:2, percent:50 } };
  expect(scoreWeatherStatistics(dates,forecastDays)).toEqual(expected);
  const calls=[];
  const result=await runWeatherStatistics({query,forecastSource:"auto",read:async (endpoint,params)=>{
    calls.push([endpoint,params]);
    if(endpoint==="homePastWeather")return {dates};
    return {forecasts:[{lead:1,days:[]},{lead:2,days:[...forecastDays.values()]}]};
  }});
  expect(result).toMatchObject(expected);
  expect(calls.map(([endpoint])=>endpoint)).toEqual(["homePastWeather","homeForecastHistory"]);
});

it("compiles common daily aggregates without a model and validates units and windows", () => {
  const today = "2026-12-18";
  const sum = localWeatherStatistics("what was the cumulative raingfall last year", today);
  const max = localWeatherStatistics("what the highest hi of the year was", today);
  const count = localWeatherStatistics("how many days had wind over 10mph and rain over 0.25 inches", today);
  expect(parseWeatherStatistics(sum.path,today)).toMatchObject({operation:"sum",field:"rain",from:"2025-01-01",until:"2025-12-31"});
  expect(parseWeatherStatistics(max.path,today)).toMatchObject({operation:"max",field:"high",from:"2026-01-01",until:"2026-12-17"});
  expect(parseWeatherStatistics(count.path,today)).toMatchObject({operation:"count",groups:[[
    {field:"wind",op:"gt",amount:10,unit:"mph"},{field:"rain",op:"gt",amount:.25,unit:"in"},
  ]]});
  expect(parseWeatherStatistics("/stats/sum/rain/f/past/last-year",today)).toHaveProperty("error");
  expect(parseWeatherStatistics("/stats/max/high/f/past/year-2027",today)).toHaveProperty("error");
});

it("compiles the last completed Dec–Feb winter and estimated clear days", () => {
  const today = "2026-12-18";
  const win = "/stats/count/snow/gt/0/in/past/last-winter";
  expect(parseWeatherStatistics(win,today)).toMatchObject({from:"2025-12-01",until:"2026-02-28",count:90,estimate:false});
  expect(parseWeatherStatistics(win,"2024-03-01")).toMatchObject({from:"2023-12-01",until:"2024-02-29",count:91});
  expect(parseWeatherStatistics(win,"2026-02-01")).toMatchObject({from:"2024-12-01",until:"2025-02-28",count:90});
  const asked = localWeatherStatistics("how many sunny days were there in 2026",today);
  expect(parseWeatherStatistics(asked.path,today)).toMatchObject({
    title:"Estimated clear days", estimate:true, from:"2026-01-01", until:"2026-12-17",
    groups:[[{field:"clear",op:"eq",amount:1,unit:"boolean"}]],
  });
  expect(parseWeatherStatistics("/stats/count/condition/is/clear/past/year-2026",today)).toHaveProperty("error");
});

it("represents snowiest and wettest years as annual rankings, not a daily maximum",()=>{
  const ranked=localWeatherStatistics("What was the snowiest year of the past decade?",today);
  expect(ranked.path).toBe("/stats/sum/snow/in/by-year/past/last-10-years");
  expect(parseWeatherStatistics(ranked.path,today)).toMatchObject({rankYears:true,operation:"sum",field:"snow",snowYear:true,from:"2016-08-01",until:"2026-07-31",years:10});
  const rain=localWeatherStatistics("Which was the rainiest year in the last 4 years?",today);
  expect(parseWeatherStatistics(rain.path,today)).toMatchObject({rankYears:true,field:"rain",years:4});
  expect(parseWeatherStatistics("/stats/sum/precip/mm/by-year/past/estimates/from/2020-01-01/to/2024-12-31",today)).toMatchObject({rankYears:true,estimate:true,output:"mm",years:5});
  expect(parseWeatherStatistics("/stats/sum/snow/in/by-year/past/from/2010-01-01/to/2025-12-31",today)).toHaveProperty("error");
});

it("uses disclosed heat-wave criteria and supports different durations and cold spells",()=>{
  const ask=q=>parseWeatherStatistics(localWeatherStatistics(q,today)?.path,today);
  expect(ask("what was the biggest heat wave of the last 20 years")).toMatchObject({
    rollingDays:3,operation:"max",field:"high",output:"f",from:"2006-12-18",until:"2026-12-17",
  });
  expect(ask("what was the worst cold snap in 2021")).toMatchObject({rollingDays:3,operation:"min",field:"low",from:"2021-01-01"});
  expect(ask("what were the hottest 5 days in a row in the past decade")).toMatchObject({rollingDays:5});
  expect(ask("what was the biggest heat wave of the last 20 years with nighttime lows over 70")).toBeNull();
});

it("uses completed winter ranges and calendar weeks for independent weather statistics",()=>{
  const ask=(prompt,anchor=today) => parseWeatherStatistics(localWeatherStatistics(prompt,anchor)?.path,anchor);
  expect(ask("How many snow days did we have winter of 24-25?")).toMatchObject({operation:"count",from:"2024-12-01",until:"2025-02-28"});
  expect(ask("How much total snowfall during the winter of 2023–24?")).toMatchObject({operation:"sum",field:"snow",from:"2023-12-01",until:"2024-02-29"});
  expect(ask("What was the hottest day last week?")).toMatchObject({operation:"max",field:"high",from:"2026-12-07",until:"2026-12-13"});
  expect(ask("Which day was the coldest last week?","2026-12-14")).toMatchObject({operation:"min",field:"low",from:"2026-12-07",until:"2026-12-13"});
  expect(ask("How much total snow in winter of 2024-26?")).toBeNull();
});

it("groups completed December–February winters for counts and snowfall in one deterministic plan", ()=>{
  const query=localWeatherStatistics("now plot the days and snowfall per winter for the past 10 years",today);
  expect(query).toEqual({view:"search",path:"/stats/snow/by-winter/in/past/from/2016-12-01/to/2026-02-28"});
  expect(parseWeatherStatistics(query.path,today)).toMatchObject({winterSeries:true,field:"snow",winters:10,estimate:false});
  const leap="2024-03-01";
  expect(localWeatherStatistics("Chart snowfall days and total snow by winter for the last two winters",leap)?.path)
    .toBe("/stats/snow/by-winter/in/past/from/2022-12-01/to/2024-02-29");
  expect(localWeatherStatistics("Graph snowfall and snow days per winter over the past decade","2024-02-29")?.path)
    .toBe("/stats/snow/by-winter/in/past/from/2013-12-01/to/2023-02-28");
  expect(parseWeatherStatistics("/stats/snow/by-winter/in/past/from/2014-12-01/to/2024-02-28",today)).toHaveProperty("error");
});
it("retains 50 completed winters and selects only the requested series",async()=>{
  const {parseWeatherStatistics,runWeatherAggregate}=await import("./weather-statistics.js");
  const query=parseWeatherStatistics("/stats/snow/days-by-winter/in/past/last-50-winters","2026-12-18");
  expect(query).toMatchObject({from:"1976-12-01",until:"2026-02-28",winters:50,winterMetric:"days"});
  expect(parseWeatherStatistics("/stats/snow/days-by-winter/in/past/last-50-winters","2026-01-18")).toMatchObject({from:"1975-12-01",until:"2025-02-28"});
  const read=vi.fn(async()=>({dailyAggregate:{winterRows:[
    {from:"1976-12-01",until:"1977-02-28",days:90,comparable:90,snowDays:0,snowCm:0},
    {from:"1977-12-01",until:"1978-02-28",days:90,comparable:0,snowDays:null,snowCm:null},
  ]}}));
  const result=await runWeatherAggregate({query,read,status:{},body:{},signal:new AbortController().signal});
  expect(result.charts).toHaveLength(1);
  expect(result.charts[0].series[0]).toMatchObject({unit:"days",values:[0,null]});
  expect(JSON.parse(read.mock.calls[0][1].dailyAggregate)).toMatchObject({winterSeries:true,from:"1976-12-01",until:"2026-02-28"});
});

it("uses Aug–Jul for snowfall years, not for explicit winter, calendar, rain, or date ranges",()=>{
  const parse=(path,anchor=today)=>parseWeatherStatistics(path,anchor);
  const snowfall="/stats/sum/snow/in/past/";
  expect(parse(snowfall+"this-year")).toMatchObject({from:"2026-08-01",until:"2026-12-17"});
  expect(parse(snowfall+"this-year","2026-07-31")).toMatchObject({from:"2025-08-01",until:"2026-07-30"});
  expect(parse(snowfall+"last-year","2026-08-01")).toMatchObject({from:"2025-08-01",until:"2026-07-31"});
  expect(parse(snowfall+"year-2023")).toMatchObject({from:"2023-08-01",until:"2024-07-31",count:366});
  expect(parse(snowfall+"calendar-year-2023")).toMatchObject({from:"2023-01-01",until:"2023-12-31"});
  expect(parse(snowfall+"from/2023-07-01/to/2023-07-31")).toMatchObject({from:"2023-07-01",until:"2023-07-31"});
  expect(parse("/stats/count/snow/gt/0/in/past/year-2022")).toMatchObject({from:"2022-08-01",until:"2023-07-31"});
  expect(parse("/stats/snow/days-by-year/in/past/last-50-years")).toMatchObject({
    winterSeries:true,snowYear:true,winterMetric:"days",winters:50,from:"1976-08-01",until:"2026-07-31"});
  expect(parse("/stats/sum/snow/in/by-calendar-year/past/last-2-years")).toMatchObject({from:"2024-01-01",until:"2025-12-31"});
});

it("uses the typed aggregate schema without relying on model-built weather paths",async()=>{
 const {compileArchiveStatistics}=await import("./weather-statistics.js");
 const series=[{operation:"avg",metric:"high",unit:"f"},{operation:"avg",metric:"low",unit:"f"}];
 expect(compileArchiveStatistics({groupBy:"month-of-year",series},today)).toEqual([
   "/stats/avg/high/f/by-month-of-year/past/all-history","/stats/avg/low/f/by-month-of-year/past/all-history"]);
 expect(compileArchiveStatistics({series,from:"2020-01-01",through:"2021-12-31"},today)).toEqual([
   "/stats/avg/high/f/past/from/2020-01-01/to/2021-12-31","/stats/avg/low/f/past/from/2020-01-01/to/2021-12-31"]);
 expect(compileArchiveStatistics({series,from:"2020-01-01",through:"2021-12-31",window:"this-year"},today)).toBeNull();
 expect(compileArchiveStatistics({series:[{operation:"avg",metric:"high",unit:"mph"}]},today)).toBeNull();
});
