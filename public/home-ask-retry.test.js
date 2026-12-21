import {describe,expect,it,vi} from "vitest";
import {runAskPlan} from "./home-ask-retry.js";
import {exactWinterRecovery} from "./home-ask-intent.js";
import {homeAskModelInput} from "./home-ask-model-input.js";

const today="2026-12-18",question="plot the number of snow days per winter for the past 50 years";
const request={question,today,selected:today,model:"host-ollama:qwen2.5:1.5b",allowCloud:true};
const wrong={status:"ready",card:{view:"chart",date:today,metric:"snow"}};
const path="/stats/snow/days-by-winter/in/past/last-50-winters";
const okay={status:"ready",card:{view:"search",path}};
describe("Ask plan repair",()=>{
  it("uses the same model and complete original wording, and records the rejected and accepted plans",async()=>{
    const modelPlan=vi.fn().mockResolvedValueOnce(wrong).mockResolvedValueOnce({status:"ready",card:{view:"search",path:path.replace("50","5")}})
      .mockResolvedValueOnce(okay);
    const result=await runAskPlan(request,{modelPlan,signal:new AbortController().signal});
    expect(result.attempts.map(x=>x.state)).toEqual(["rejected","rejected","accepted"]);
    expect(result.result).toEqual(okay);
    expect(modelPlan.mock.calls.every(([arg])=>arg.question===question && arg.model===request.model)).toBe(true);
    expect(modelPlan.mock.calls[1][0].repair).toContain(path);
    expect(JSON.parse(homeAskModelInput(question,today,today,null,[],modelPlan.mock.calls[1][0].repair).input.question))
      .toMatchObject({question,repair:expect.stringContaining(path)});
  });
  it("uses only an exact verified fallback after exhausting repair, not for additional conditions",async()=>{
    const modelPlan=vi.fn().mockResolvedValue(wrong);
    const result=await runAskPlan(request,{modelPlan,signal:new AbortController().signal});
    expect(modelPlan).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({verifiedFallback:true,result:{card:{path}},attempts:[
      {state:"rejected"},{state:"rejected"},{state:"rejected"},{state:"rejected"},{state:"verified"}]});
    for(const extra of [" only on Tuesdays"," in Boston"," with less than an inch"," using snow depth"," and graph the temperatures also"]) {
      expect(exactWinterRecovery(question+extra,today)).toBeNull();
    }
    expect((await runAskPlan({...request,question:question+" only on Tuesdays"},{modelPlan,maxAttempts:2,signal:new AbortController().signal})).result)
      .toEqual({status:"invalid"});
  });
  it("does not retry cancelled or unconfigured models",async()=>{
    const controller=new AbortController();
    const modelPlan=vi.fn().mockImplementation(()=>{controller.abort();return wrong;});
    await expect(runAskPlan(request,{modelPlan,signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
    expect(modelPlan).toHaveBeenCalledTimes(1);
    const unconfigured=vi.fn().mockResolvedValue({status:"unconfigured"});
    expect((await runAskPlan(request,{modelPlan:unconfigured,signal:new AbortController().signal})).result.status).toBe("unconfigured");
    expect(unconfigured).toHaveBeenCalledTimes(1);
  });
});

it("rejects a calendar-year lookup for an ordinary annual snowfall question",async()=>{
  const modelPlan=vi.fn().mockResolvedValue({status:"ready",card:{view:"search",path:"/stats/sum/snow/in/past/calendar-year-2025"}});
  const result=await runAskPlan({...request,question:"How much snow last year?"},{modelPlan,maxAttempts:2,signal:new AbortController().signal});
  expect(result).toMatchObject({verifiedFallback:true,result:{card:{path:"/stats/sum/snow/in/past/last-year"}}});
  expect(modelPlan.mock.calls[1][0].repair).toContain("August 1");
});

it("blocks the exact reported 50-winter misroute for a single snow-year-to-date count",async()=>{
  const question="how many snow days so far this year";
  const {automaticAskCard}=await import("./home-ask-intent.js");
  const expected="/stats/count/snow/gt/0/in/past/from/2026-08-01/to/2026-12-17";
  expect(automaticAskCard(question,{today},{firstQuestion:true})).toMatchObject({path:expected});
  expect(automaticAskCard(question,{today},{firstQuestion:false})).toBeNull();
  const modelPlan=vi.fn().mockResolvedValue(okay);
  const result=await runAskPlan({question,today},{modelPlan,signal:new AbortController().signal});
  expect(result.attempts.map(attempt=>attempt.state)).toEqual(["rejected","rejected","verified"]);
  expect(result.result.card.path).toBe(expected);
});

it("does not display a model's bare number as a chart and switches to the supported tool loop",async()=>{
  const modelPlan=vi.fn().mockResolvedValue({status:"ready",card:{view:"reply",message:"4"}});
  const result=await runAskPlan({...request,question:"plot the average high and low by month plus the record highs and lows"},
    {modelPlan,maxAttempts:2,signal:new AbortController().signal});
  expect(result.result).toMatchObject({status:"ready",card:{view:"workflow"}});
  expect(result.attempts.map(row=>row.state)).toEqual(["rejected","rejected"]);
  expect(modelPlan.mock.calls[1][0].repair).toContain("visualization");
});

it("shows bridge failures separately from rejected model replies without echoing provider diagnostics",async()=>{
  const {askFailureReason}=await import("./home-ask-retry.js");
  expect(askFailureReason(Object.assign(Error("internal credential information"),{askStatusCode:503}))).toContain("HTTP 503");
  expect(askFailureReason(Object.assign(Error("untrusted text"),{askStatusCode:422}))).toContain("model replied");
  const modelPlan=vi.fn().mockRejectedValue(Object.assign(Error("The host Claude Code connection isn’t ready. Internal details."),{askStatusCode:503}));
  const out=await runAskPlan({...request,question:"Plot the hourly wind"},{modelPlan,signal:new AbortController().signal});
  expect(modelPlan).toHaveBeenCalledTimes(1);
  expect(out.attempts[0]).toMatchObject({state:"unavailable",reason:"The host Claude Code connection isn’t ready. Check its login or restart Regardless."});
});

it("uses the Stop signal directly for Claude planning without starting an app stopwatch",async()=>{
  const stop=new AbortController();
  const modelPlan=vi.fn(async(_request,signal)=>{
    expect(signal).toBe(stop.signal);
    return okay;
  });
  const result=await runAskPlan({...request,model:"host-claude-code:claude-sonnet-5-5"},{modelPlan,signal:stop.signal});
  expect(result.result).toEqual(okay);
});

it("does not retry Groq authentication or quota failures or launch another provider", async () => {
  for (const status of [401, 429]) {
    const modelPlan=vi.fn().mockRejectedValue(Object.assign(Error("untrusted provider detail"),{askStatusCode:status}));
    const out=await runAskPlan({...request,question:"Plot the wind for a sailing launch and explain the safety criteria",
      model:"browser-groq"},{modelPlan,signal:new AbortController().signal});
    expect(modelPlan).toHaveBeenCalledTimes(1);
    expect(out.result).toEqual({status:"invalid"});
    expect(out.providerFailure).toMatch(status===401?/Groq rejected/:/Groq is rate-limited/);
    expect(out.attempts[0].reason).not.toContain("untrusted");
  }
});

it("repairs a Groq JSON rejection once and still accepts a verified query", async () => {
  const modelPlan=vi.fn().mockRejectedValueOnce(Object.assign(Error("invalid result"),{askStatusCode:422})).mockResolvedValueOnce(okay);
  const out=await runAskPlan({...request,model:"browser-groq"},{modelPlan,signal:new AbortController().signal});
  expect(modelPlan).toHaveBeenCalledTimes(2);
  expect(out.result).toEqual(okay);
  expect(out.attempts.map(a=>a.state)).toEqual(["rejected","accepted"]);
});
