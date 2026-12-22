import { beforeEach,describe,expect,it,vi } from "vitest";
import { parseBeachCatalog } from "../marine/beach-catalog.js";
import { getSource } from "../weather/upstream.js";
import { browserSurfCatalog,browserSurfForecast } from "./surf-forecast.js";

vi.mock("../weather/upstream.js",async (getOriginal)=>{
  const original=await getOriginal<typeof import("../weather/upstream.js")>();
  return {...original,getSource:vi.fn()};
});
const point={latitude:"44.0582",longitude:"-121.3153",timezone:"America/Los_Angeles",nearest:"1"};
const catalog=async()=>parseBeachCatalog("OR\t1\tNewport Beach\t44.61\t-124.07\t44.61\t-124.07");
const mocked=vi.mocked(getSource);
beforeEach(()=>{
  vi.useFakeTimers({toFake:["Date"]});
  vi.setSystemTime(new Date("2026-12-21T19:00:00Z"));
  mocked.mockReset();
});
describe("browser-only surf forecasts",()=>{
  it("selects the coast, fetches waves first and preserves paperless source receipts",async()=>{
    mocked.mockImplementation(async url=>{
      expect(url.hostname).toBe("marine-api.open-meteo.com");
      expect(url.searchParams.get("longitude")).toBe("-124.0700");
      expect(url.searchParams.get("forecast_days")).toBe("8");
      return {body:JSON.stringify({latitude:44.61,longitude:-124.07,utc_offset_seconds:0,
        hourly_units:{wave_height:"m",wave_period:"s"},
        hourly:{time:["2026-12-21T19:00"],wave_height:[1.4],wave_period:[11]}}),
        retrievedAt:"2026-12-21T19:01:00Z",expires:Date.now()+60_000,stale:true};
    });
    const answer=await browserSurfForecast(point,catalog);
    expect(answer).toMatchObject({status:"ready",beach:{name:"Newport Beach"},stale:true,days:[
      expect.objectContaining({waveHeightM:1.4,wavePeriodS:11,windSpeedMs:null}),
      ...Array.from({length:6},()=>expect.objectContaining({waveHeightM:null})),
    ]});
    expect(mocked).toHaveBeenCalledTimes(1);
  });
  it("does not present far-away grid cells as a forecast for the selected place",async()=>{
    mocked.mockResolvedValue({body:JSON.stringify({latitude:1,longitude:1,utc_offset_seconds:0}),
      retrievedAt:"2026-12-21T19:01:00Z",expires:0});
    expect((await browserSurfForecast({...point,nearest:"0"},catalog)).status).toBe("no-coverage");
  });
  it("loads only the packaged catalog files, once for repeat lookups",async()=>{
    const fetchFixture=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("OR\t1\tWest Beach\t44\t-124\t44\t-124"))
      .mockResolvedValueOnce(new Response("")).mockResolvedValueOnce(new Response(""));
    const read=browserSurfCatalog(new URL("https://example.invalid/member/"),fetchFixture);
    expect(await read()).toMatchObject([{name:"West Beach"}]);
    expect(await read()).toHaveLength(1);
    expect(fetchFixture.mock.calls.map(([url])=>String(url))).toEqual([
      "https://example.invalid/member/surf-catalog/pacific.tsv",
      "https://example.invalid/member/surf-catalog/atlantic.tsv",
      "https://example.invalid/member/surf-catalog/gulf-and-islands.tsv",
    ]);
  });
});
