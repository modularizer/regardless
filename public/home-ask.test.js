import { describe, expect, it } from "vitest";
import { coastalSeas, describeAskAction, readAskView } from "./home-ask-views.js";
import { localAskCard, validateAskCard } from "./home-ask-intent.js";
import { resolveLinkPlace } from "./home-weather-link-place.js";
import {
  appPagePath,
  formatAskCardPath,
  parseAskCardPath,
  parseWeatherLocationPath,
  weatherDocumentHeaders,
  weatherPathQuestion,
} from "./weather-path.js";

const today = "2026-12-18";
describe("Home Ask view contracts", () => {
  it("uses the same typed card intents for an exact link and an ordinary request", () => {
    const a = localAskCard("Plot wind yesterday", { today });
    const b = localAskCard("/2026-12-17/hourly/wind", { today });
    expect(a).toEqual(b);
    expect(a).toMatchObject({ date: "2026-12-17", view: "chart", metric: "wind" });
    expect(localAskCard("And tomorrow?", { today, previous: a })).toMatchObject({ view: "chart", date: "2026-12-19", metric: "wind" });
  });
  it("keeps selection dates and leads separate", () => {
    expect(localAskCard("Show 2 days out for yesterday", { today })).toMatchObject({ view: "archive", date: "2026-12-17", lead: 2 });
    expect(localAskCard("Show forecast history for yesterday", { today })).toMatchObject({ view: "history", date: "2026-12-17" });
    expect(localAskCard("Plot wind in Paris tomorrow",{today})).toMatchObject({view:"chart",metric:"wind",location:"Paris",locationDate:"tomorrow",date:"2026-12-19"});
  });
  it("never promotes an untrusted model result to code, a write, or a fabricated measurement", () => {
    expect(validateAskCard({ view: "execute", path: "/api" }, today)).toBeNull();
    expect(validateAskCard({ view: "day", date: today, markup: "<b>hello</b>" }, today)).toBeNull();
    expect(validateAskCard({ view: "search", path: "https://example.com" }, today)).toBeNull();
    expect(validateAskCard({ view: "search", path: "//snow/gt/2/in/latest" }, today)).toBeNull();
    expect(validateAskCard({ view: "chart", date: "2026-12-19", source: "observed" }, today)).toBeNull();
    expect(validateAskCard({ view: "archive", date: today, lead: 28 }, today)).toBeNull();
    expect(validateAskCard({ view: "day", date: "2026-02-30" }, today)).toBeNull();
  });
  it("round trips an archive or filtered chart without search parameters", () => {
    const path = "/here/2026-12-18/2-days-out/day-overview/model-ecmwf";
    expect(appPagePath.test(path)).toBe(true);
    const answer = parseAskCardPath(parseWeatherLocationPath(path).path);
    expect(answer).toMatchObject({ view: "archive", lead: 2, date: today, model: "ecmwf" });
    expect("/here/" + formatAskCardPath(answer, answer.model)).toBe(path);
    expect(parseAskCardPath("/tomorrow/hourly/rain/latest")).toMatchObject({ view: "chart", metric: "rain", source: "forecast" });
  });
});

describe("Home location links", () => {
  it("handles recipient location, decimal points, named places and address plus date", () => {
    for (const path of [
      "/here",
      "/here/snow/gt/2/in/latest",
      "/at/44.05/-121.31/yesterday",
      "/in/springfield/illinois/tomorrow",
      "/address/123-main-st/springfield/illinois/jan/20/2026",
    ]) {
      expect(appPagePath.test(path)).toBe(true);
      expect(parseWeatherLocationPath(path).invalid).not.toBe(true);
    }
    expect(parseWeatherLocationPath("/at/200/-121/today").invalid).toBe(true);
    expect(parseWeatherLocationPath("/in/montr%C3%A9al/qu%C3%A9bec/2026-12-18").names).toEqual(["montréal", "québec"]);
    expect(parseWeatherLocationPath("/address/123-main-st/springfield/illinois/jan/20/2026").path).toBe("/jan/20/2026");
    expect(parseWeatherLocationPath("/at/44.05/-121.31/what-about-snow").path).toBe("/what-about-snow");
  });
  it("does not guess between same-name places", async () => {
    const place = { name: "Springfield", longitude: -121, timezone: "America/Los_Angeles" };
    const read = async () => [
      { ...place, latitude: 44, region: "Illinois, United States" },
      { ...place, latitude: 31, region: "Missouri, United States" },
    ];
    expect(await resolveLinkPlace(parseWeatherLocationPath("/in/springfield/today"), read)).toHaveLength(2);
    expect(await resolveLinkPlace(parseWeatherLocationPath("/in/springfield/il/us/today"), read)).toMatchObject([{ latitude: 44 }]);
  });
  it("offers AI interpretation only for document-like paths and excludes obvious secrets", () => {
    expect(weatherDocumentHeaders({ accept: "text/html,application/xhtml+xml", "sec-fetch-dest": "document" })).toBe(true);
    expect(weatherDocumentHeaders({ accept: "application/json", "sec-fetch-dest": "empty" })).toBe(false);
    expect(weatherPathQuestion("/weather/show-when-the-next-windy-day-is")).toContain("Interpret this weather URL");
    for (const path of [
      "/here/tomorrow",
      "/api/key/123",
      "/account/reset-password/xyz",
      "/x/%2e%2e/y",
      "/redirect/https%3A%2F%2Fx",
      "/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    ]) {
      expect(weatherPathQuestion(path)).toBeNull();
    }
  });
});

it("describes the exact weather request without attributing data retrieval to AI", () => {
  const exact = localAskCard("when is the last day we got over a foot of snow", { today });
  expect(describeAskAction(exact, today, "icon", false)).toEqual({
    origin: "No AI used", action: "App search",
    summary: "Snowfall > 12″ · Station measurements & storm reports · Newest first",
    path: "/snow/gt/12/in/past",
  });
  const plan = validateAskCard({ view: "search", path: "/rain/gt/1/in/latest" }, today);
  expect(describeAskAction(plan, today, "icon", true)).toMatchObject({
    origin: "AI translated", action: "App search", path: "/rain/gt/1/in/latest/model-icon",
  });
  expect(describeAskAction({ view: "search", path: "/last-snow" }, today, undefined, false).summary)
    .toContain("Station records and labeled estimates");
});

it("keeps a named place with the search and rejects model plans that drop essential semantics", async () => {
 const { askCapabilityIssue } = await import("./home-ask-intent.js");
 const card = localAskCard("when did davis, ca last get snow", {today});
 expect(card).toEqual({view:"search",path:"/snow/gt/0/in/past",location:"Davis, CA"});
 expect(describeAskAction(card,today)).toMatchObject({path:"/in/davis/ca/snow/gt/0/in/past"});
 expect(localAskCard("when did Davis CA last get snow",{today})).toEqual(card);
 expect(askCapabilityIssue("when did it snow followed by a sunny day",card)?.message).toContain("linked-day");
 expect(askCapabilityIssue("what percent of the time did the forecast call for lightning",card)?.message).toContain("statistic");
 expect(askCapabilityIssue("show only measured days without estimates",{view:"search",path:"/snow/gt/0/in/past/estimates"})?.message).toContain("measurements only");
});

it("answers sunset and other sky times deterministically and uses the location timezone",async()=>{
  const {automaticAskCard}=await import("./home-ask-intent.js");
  const {readAskView,askViewMessage}=await import("./home-ask-views.js");
  const {parseAskCardPath,formatAskCardPath,appPagePath}=await import("./weather-path.js");
  const now="2026-12-18";
  const card=automaticAskCard("when is sunset tomorrow?",{today:now},{firstQuestion:false});
  expect(card).toEqual({view:"sky",date:"2026-12-19",event:"sunset"});
  expect(automaticAskCard("what time does the sun rise tomorrow?",{today:now},{firstQuestion:true})).toMatchObject({event:"sunrise"});
  expect(parseAskCardPath("/tomorrow/sunset")).toMatchObject({view:"sky",date:"tomorrow",event:"sunset"});
  expect(appPagePath.test("/here/tomorrow/sunset")).toBe(true);
  expect(formatAskCardPath(card)).toBe("2026-12-19/sunset");
  const result=await readAskView(card,{params:()=>new URLSearchParams({timezone:"America/Los_Angeles"}),
    fetchData:()=>{throw Error("Should not fetch a weather forecast");},readSky:async()=>({sunsetAt:"2026-12-20T00:28:00Z"})},new AbortController().signal);
  expect(askViewMessage(result)).toMatch(/4:28\s*PM PST/);
});

it("lets simple conversation reply in chat and computes arithmetic without requiring any view",async()=>{
  const {automaticAskCard,localAskArithmetic,validateAskCard}=await import("./home-ask-intent.js");
  const ctx={today:"2026-12-18"};
  expect(automaticAskCard("2+2",ctx,{firstQuestion:false})).toEqual({view:"reply",message:"4"});
  expect(localAskArithmetic("what is 2 × (17 - 3) / 4?")).toEqual({view:"reply",message:"7"});
  expect(localAskArithmetic("2026-12-18")).toBeNull();
  expect(localAskArithmetic("1; console.log(2)")).toBeNull();
  expect(validateAskCard({view:"reply",message:"Hello!"},ctx.today)).toEqual({view:"reply",message:"Hello!"});
});

it("opens night's art with a real date and lunar phase instead of requiring a moonrise",async()=>{
  const {automaticAskCard}=await import("./home-ask-intent.js");
  const {readAskView,askViewMessage}=await import("./home-ask-views.js");
  const {parseAskCardPath,appPagePath}=await import("./weather-path.js");
  const today="2026-12-18";
  const card=automaticAskCard("show the night sky tonight",{today},{firstQuestion:true});
  expect(card).toEqual({view:"sky",date:today,event:"night-sky"});
  expect(parseAskCardPath("/tonight/night-sky")).toMatchObject({view:"sky",event:"night-sky",date:"tonight"});
  expect(appPagePath.test("/here/tonight/night-sky")).toBe(true);
  const result=await readAskView(card,{params:()=>new URLSearchParams({timezone:"America/Los_Angeles"}),
    readSky:async()=>({moon:{phase:"waxing-gibbous",illuminationFraction:.72}})},new AbortController().signal);
  expect(askViewMessage(result)).toContain("Waxing gibbous · 72% illuminated");
});

it("answers offshore wave-height requests on the selected local date without a model",async()=>{
  const {automaticAskCard}=await import("./home-ask-intent.js");
  const {readAskView,askViewMessage}=await import("./home-ask-views.js");
  const {parseAskCardPath,appPagePath}=await import("./weather-path.js");
  const today="2026-12-18", date="2026-12-19";
  expect(automaticAskCard("how big are the waves in San Diego tomorrow?",{today},{firstQuestion:false})).toBeNull();
  const card=localAskCard("how big are the waves in San Diego tomorrow?",{today});
  expect(card).toEqual({view:"marine",date,location:"San Diego",locationDate:"tomorrow"});
  expect(automaticAskCard("show the wave forecast tomorrow",{today},{firstQuestion:false})).toMatchObject({view:"marine",date});
  expect(parseAskCardPath("/tomorrow/waves")).toMatchObject({view:"marine",date:"tomorrow"});
  expect(appPagePath.test("/in/san-diego/california/united-states/tomorrow/waves")).toBe(true);
  const signal=new AbortController().signal, params=()=>new URLSearchParams({kind:"marine"});
  const fetchData=async request=>{
    expect(request).toBe("homeForecastContext?kind=marine");
    return { dates:{[date]:[[null,17,1],[null,17,1.5]],"2026-12-20":[[null,null,8]]} };
  };
  const result=await readAskView(card,{params,fetchData},signal);
  expect(askViewMessage(result)).toMatch(/3.3–4.9 ft \(1–1.5 m\).*Not a beach-break forecast/);
});

it("uses three separate marine samples for a named coast without the active location",async()=>{
  const {automaticAskCard}=await import("./home-ask-intent.js");
  const {readAskView}=await import("./home-ask-views.js");
  const today="2026-12-18";
  expect(automaticAskCard("what is the wave forecast for the Oregon Coast tomorrow?",{today},{firstQuestion:false})).toBeNull();
  const card=localAskCard("what is the wave forecast for the Oregon Coast tomorrow?",{today});
  expect(card).toMatchObject({view:"marine",location:"Oregon Coast",date:"2026-12-19"});
  const locations=[];
  const answer=await readAskView(card,{today,params:()=>{throw Error("Active location must not be used");},
    fetchData:async path=>{
      const q=new URLSearchParams(path.split("?")[1]);
      if(q.has("latitude")) locations.push(q.get("latitude"));
      return {dates:{"2026-12-19":[[null,null,2]]}};
    },
  },new AbortController().signal);
  expect(locations).toEqual(["46.16","44.63","42.06"]);
  expect(answer.answer.preview).toMatchObject({value:"6.6 ft",kind:"Modeled offshore waves"});
  expect(answer.model.marineRegion.points.map(point=>point.feet)).toEqual(["6.6 ft","6.6 ft","6.6 ft"]);
});

describe("Marine answer summaries", () => {
  it("skips saved bulletins and doesn't confuse swell or surf with seas", () => {
    expect(coastalSeas({stale:true,periods:[{period:"SAT",forecast:"Seas 15 to 17 ft."}]})).toBeNull();
    expect(coastalSeas({periods:[{period:"SAT",forecast:"W swell 20 ft. Breaking surf 27 ft."}]})).toBeNull();
    expect(coastalSeas({periods:[{period:"SAT NIGHT",forecast:"Seas 20 ft."},
      {period:"SAT",forecast:"Seas 13 to 18 ft. W swell 16 ft."}]})).toEqual([13,18]);
  });
  it("gives a compact range, warning summary and coverage instead of listing zone codes", async () => {
    const card={view:"marine",location:"Oregon Coast",date:"2026-12-19"};
    const zone=(id,forecast,stale=false)=>({id,stale,periods:[{period:"SAT",forecast}]});
    const official={
      zones:[zone("PZZ251","Seas 15 to 17 ft."),zone("PZZ252","Seas 13 to 18 ft."),zone("PZZ253","Seas 8 to 22 ft.",true)],
      alerts:[{kind:"marine",event:"Hazardous Seas Warning"},{kind:"marine",event:"Hazardous Seas Warning"},{kind:"beach",event:"High Surf Warning"}],
    };
    const result=await readAskView(card,{fetchData:async path=>path.startsWith("homeOfficialCoastal") ? official : {dates:{}}},new AbortController().signal);
    expect(result.answer.preview).toMatchObject({value:"13–18 ft",kind:"NWS nearshore seas",source:"2/3 zones",note:"High Surf Warning · +1 more",effect:"wave"});
    expect(result.answer.message).not.toMatch(/PZZ|Hazardous Seas Warning/);
  });
});
it("does not mistake grouped or historical plots for an hourly view", async()=>{
  const {askPlotScopeIssue,automaticAskCard}=await import("./home-ask-intent.js");
  const today="2026-12-18",env={today}, flags={firstQuestion:true};
  const ask="plot the number of snow days per winter for the past 50 years";
  expect(automaticAskCard(ask,env,flags)).toBeNull();
  for(const text of ["Plot the rain totals by month over 3 years","Graph the daily highs for the past year","Plot snow over the last 10 days"]){
    expect(automaticAskCard(text,env,flags),text).toBeNull();
  }
  expect(automaticAskCard("Plot wind yesterday",env,flags)).toMatchObject({view:"chart",metric:"wind"});
  expect(askPlotScopeIssue(ask,{view:"chart",date:today,metric:"snow"},today)?.repair).toContain("/days-by-winter/in/past/last-50-winters");
  expect(askPlotScopeIssue(ask,{view:"search",path:"/stats/snow/days-by-winter/in/past/last-5-winters"},today)).not.toBeNull();
  expect(askPlotScopeIssue(ask,{view:"search",path:"/stats/snow/totals-by-winter/in/past/last-50-winters"},today)).not.toBeNull();
  expect(askPlotScopeIssue(ask,{view:"search",path:"/stats/snow/days-by-winter/in/past/last-50-winters"},today)).toBeNull();
});
