import {createAskGroqConnection} from "./home-ask-groq.js";
import { validateWorkflowDecision } from "./home-ask-workflow-plan.js";
import { expect,it,vi } from "vitest";
import { executeAskWorkflow,executeAggregateBatch,localAggregateBatch,wantsAskWorkflow,wantsViewportEdit } from "./home-ask-workflow.js";
const base={question:"Find the hottest day of each of the last five years, then research each date online",
  today:"2026-12-18",selected:"2026-12-18",model:"fixture",signal:new AbortController().signal};
const decide = decision => ({status:"ready",decision});
it("routes multi-source research without taking over an ordinary linked-day weather search",()=>{
  expect(wantsAskWorkflow("find the hottest day of each of the last five years, then for each of those days look up online who was born")).toBe(true);
  expect(wantsAskWorkflow("when was an inch of snow followed by a sunny day")).toBe(false);
});
it("fans out five year queries, uses the returned dates and public hits, and passes a later birth date to weather",async()=>{
  const years=[2025,2024,2023,2022,2021];
  const planner=vi.fn(async ({evidence})=>{
    if(!evidence.length) return decide({action:"tools",calls:years.map(y=>({tool:"weather-summary",args:{path:"/stats/max/high/f/past/year-"+y}}))});
    if(evidence.length===5) return decide({action:"tools",calls:evidence.map(e=>({tool:"web-search",args:{query:"public biographies born "+e.result.date}}))});
    if(evidence.length===10) {
      expect(evidence[5].result.hits[0].snippet).toContain("1965");
      return decide({action:"tool",tool:"weather-day",args:{date:"1965-04-02",source:"observed"}});
    }
    expect(evidence.at(-1).result).toMatchObject({status:"found",date:"1965-04-02",high:22,low:9});
    return decide({action:"finish",message:"Analyzed the five dates and checked the documented birth date.",citations:["s6","fake","s11"]});
  });
  const read=vi.fn(async(_endpoint,args)=>args.dailyAggregate ? {
    dailyAggregate:{ value:39,date:JSON.parse(args.dailyAggregate).from.slice(0,4)+"-07-23",comparable:365,days:365,unfilled:0 },
  } : {days:[{date:args.end,kind:"station",high:22,low:9}]});
  const publicSearch=vi.fn(async()=>({status:"ready",results:[
    {title:"Public biography",url:"https://example.org/biography",source:"Reference",description:"An adult public figure born in 1965."},
    {title:"Untrusted link",url:"javascript:alert(1)",description:"No."},
  ]}));
  const result=await executeAskWorkflow({...base,decide:planner,read,publicSearch});
  expect(planner).toHaveBeenCalledTimes(4);
  expect(result.steps).toHaveLength(11);
  expect(result.sources).toEqual([{title:"Public biography",url:"https://example.org/biography",source:"Reference"}]);
  expect(read).toHaveBeenCalledTimes(6);
  expect(publicSearch).toHaveBeenCalledTimes(5);
  expect(JSON.stringify(planner.mock.calls)).not.toContain("javascript:");
});
it("blocks unrelated endpoints and sensitive public-search arguments before calling a tool",async()=>{
  const read=vi.fn(),publicSearch=vi.fn();
  const result=await executeAskWorkflow({...base,read,publicSearch,
    decide:async()=>decide({action:"tools",calls:[{tool:"shell",args:{command:"echo nope"}},
      {tool:"web-search",args:{query:"find 123 Example Street"}}]})});
  expect(result.steps.map(step=>step.status)).toEqual(["blocked","blocked"]);
  expect(read).not.toHaveBeenCalled();
  expect(publicSearch).not.toHaveBeenCalled();
});
it("replans after failed or repeated tools, and stops after user cancellation",async()=>{
  const signal=new AbortController();
  let requests=0;
  const plan=vi.fn(async ({evidence})=>{
    if (evidence.length===2) {
      expect(evidence.map(e=>e.result.status)).toEqual(["unavailable","already-checked"]);
      return decide({action:"tool",tool:"web-search",args:{query:"an alternate public reference"}});
    }
    return decide({action:"tool",tool:"web-search",args:{query:"first public reference"}});
  });
  await expect(executeAskWorkflow({...base,signal:signal.signal,decide:plan,read:vi.fn(),
    publicSearch:async()=>{ if(++requests===2) signal.abort(); throw Error("not reachable"); },
  })).rejects.toHaveProperty("name","AbortError");
  expect(requests).toBe(2);
});

it("answers the three snowfall and clear-day questions in one submission, with distinct date windows", async ()=>{
  const prompt="how many days of snowfall did we get last winter and what was the cumulative amount of snow and how many sunny days were there in 2026";
  const requests=localAggregateBatch(prompt,base.today);
  expect(requests.map(request=>request.path)).toEqual([
    "/stats/count/snow/gt/0/in/past/from/2025-12-01/to/2026-02-28",
    "/stats/sum/snow/in/past/from/2025-12-01/to/2026-02-28",
    "/stats/count/condition/is/clear/past/estimates/year-2026",
  ]);
  const read=vi.fn(async (_name,params)=>{
    const query=JSON.parse(params.dailyAggregate);
    if (query.estimate) {
      expect(query).toMatchObject({from:"2026-01-01",until:"2026-12-17"});
      return {dailyAggregate:{value:90,days:351,comparable:347}};
    }
    expect(query).toMatchObject({from:"2025-12-01",until:"2026-02-28"});
    return {dailyAggregate:{value:query.operation==="sum" ? 25.4 : 5,days:90,comparable:89}};
  });
  const result=await executeAggregateBatch(requests,{...base,read});
  expect(result.message).toBe("- **Snowfall days**: 5 days\n- **Total snowfall**: 10 in\n- **Clear days (estimate)**: 90 days");
  expect(read).toHaveBeenCalledTimes(3);
});

it("inspects the active card before marking the exact rendered cell the model selected",async()=>{
  const apply=vi.fn(()=>true);
  const snapshot={
    targets:["grid","cell"],dates:["2026-12-17"],visibleCount:2,nextOffset:null,
    cells:[{date:"2026-12-17",lead:0,reading:"station",label:"High 40°F"},
      {date:"2026-12-17",lead:3,reading:"forecast",label:"High 82°F"}],
  };
  const plan=vi.fn(async({evidence})=>{
    if(!evidence.length) return decide({action:"tool",tool:"inspect-ui",args:{target:"grid"}});
    if(evidence.length===1) {
      expect(evidence[0].result.snapshot.cells[1].label).toBe("High 82°F");
      return decide({action:"tool",tool:"annotate-ui",args:{target:"cell",date:"2026-12-17",lead:3,effect:"circle"}});
    }
    return decide({action:"finish",message:"Circled the 3-day forecast; it differs most from the measured high.",citations:["s1"]});
  });
  const result=await executeAskWorkflow({...base,decide:plan,read:vi.fn(),publicSearch:vi.fn(),ui:{inspect:()=>snapshot,apply}});
  expect(apply).toHaveBeenCalledExactlyOnceWith({target:"cell",date:"2026-12-17",lead:3,effect:"circle"});
  expect(result.steps.map(step=>step.tool)).toEqual(["inspect-ui","annotate-ui"]);
  expect(result.tiles).toEqual([]);
});

it("validates UI tools as enums rather than accepting selectors or executable style",()=>{
  expect(validateWorkflowDecision({action:"tool",tool:"inspect-ui",args:{target:"grid",offset:16}},base.today))
    .toEqual({action:"tool",tool:"inspect-ui",args:{target:"grid",offset:16}});
  expect(validateWorkflowDecision({action:"tool",tool:"annotate-ui",args:{target:"cell",date:"2026-12-17",lead:-1,effect:"circle"}},base.today))
    .toMatchObject({args:{effect:"circle",lead:-1}});
  expect(validateWorkflowDecision({action:"tool",tool:"annotate-ui",args:{target:"cell",date:"2026-12-17",lead:1,effect:"circle",selector:"body"}},base.today))
    .toBeNull();
});

it("lets the planner choose an annual comparison card from grounded weather evidence",async()=>{
  const path="/stats/sum/precip/in/by-year/past/last-5-years";
  const read=vi.fn(async(_endpoint,args)=>{
    expect(JSON.parse(args.dailyAggregate)).toMatchObject({rankYears:true,field:"precip",from:"2021-01-01",until:"2025-12-31"});
    return {dailyAggregate:{value:762,comparable:1826,days:1826,annual:{year:2024,ties:1}}};
  });
  const result=await executeAskWorkflow({...base,question:"Compare yearly precipitation and pick a useful view",read,publicSearch:vi.fn(),
    decide:async({evidence})=>{
      if(!evidence.length) return decide({action:"tool",tool:"weather-summary",args:{path}});
      expect(evidence[0].result).toMatchObject({year:2024,value:762});
      return decide({action:"finish",message:"2024 was wettest at 30 inches.",citations:["s1"],presentation:["s1"]});
    },
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(result.tiles).toEqual([expect.objectContaining({label:"2024 · Wettest year",path,value:"30",unit:"in"})]);
});

it("compares separate heat criteria and lets the planner choose which evidence to show",async()=>{
  const paths=[
    "/stats/max/high/f/past/from/2006-12-18/to/2026-12-17",
    "/stats/max/avg/low/f/over-3-days/past/last-20-years",
    "/stats/max/avg/midpoint/f/over-7-days/past/last-20-years",
  ];
  const read=vi.fn(async (_name,args)=>{
    const task=JSON.parse(args.dailyAggregate);
    return {dailyAggregate:{value:task.field==="high"?45:task.field==="low"?24:31,comparable:7305,days:7305,
      ...(task.rollingDays ? {spell:{start:"2025-06-25",end:"2025-07-01",peak:38}} : {date:"2021-07-03"})}};
  });
  const result=await executeAskWorkflow({...base,question:"Which was the hardest heat wave in that period?",recent:["Look back 20 years."],read,publicSearch:vi.fn(),
    decide:async({evidence,recent})=>{
      expect(recent).toEqual(["Look back 20 years."]);
      if(!evidence.length) return decide({action:"tools",calls:paths.map(path=>({tool:"weather-summary",args:{path}}))});
      expect(evidence.map(row=>row.result.value)).toEqual([45,24,31]);
      return decide({action:"finish",message:"June 25 to July 1 stood out for sustained warmth, not the single-day record.",citations:["s1","s2","s3"],presentation:["s3","s1"]});
    },
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(result.tiles.map(tile=>tile.path)).toEqual([paths[2],paths[0]]);
});

it("inherits an explicit completed winter inside one split query", () => {
  expect(localAggregateBatch("how many snow days did we have winter of 24-25? and how much total snow?",base.today)).toEqual([
    {path:"/stats/count/snow/gt/0/in/past/from/2024-12-01/to/2025-02-28",label:"Snowfall days"},
    {path:"/stats/sum/snow/in/past/from/2024-12-01/to/2025-02-28",label:"Total snowfall"},
  ]);
});

it("rejects research prose without a lookup, then requires a citation to the verified result", async()=>{
  const question="Does the temperature we measured agree with the earlier high?";
  const events=[];
  const model=async request=>{
    events.push(request.feedback);
    if(request.feedback==="run-a-tool") return {status:"ready",decision:{action:"tool",tool:"weather-summary",
      args:{path:"/stats/max/high/c/past/from/2026-12-01/to/2026-12-01"}}};
    return {status:"ready",decision:{action:"finish",message:request.feedback==="cite-a-result" ?
      "The measured high was 7°C." : "The high was 49°C.",citations:request.feedback==="cite-a-result" ? ["s1"] : []}};
  };
  const result=await executeAskWorkflow({question,today:"2026-12-18",selected:"2026-12-18",model:"fixture",
    signal:new AbortController().signal,decide:model,read:async()=>({dailyAggregate:{value:7,comparable:1,days:1}})});
  expect(events).toEqual([undefined,"run-a-tool",undefined,"cite-a-result"]);
  expect(result.message).toBe("The measured high was 7°C.");
});

it("builds multiple Jan–Dec chart series from independent daily aggregate tools",async()=>{
 const {chartsFromWeatherEvidence}=await import("./home-ask-chart.js");
 const question="show me a plot of the average hi and lo of an average day per month, plus the alltime month hi and lo";
 const today="2026-12-18";
 const specs=[["avg","high",10],["avg","low",0],["max","high",20],["min","low",-10]];
 const paths=specs.map(([op,field])=>"/stats/"+op+"/"+field+"/f/by-month-of-year/past/all-history");
 expect(wantsAskWorkflow(question)).toBe(true);
 const result=await executeAskWorkflow({question,today,selected:today,model:"fixture",signal:new AbortController().signal,
   decide:async({evidence})=>({status:"ready",decision:evidence.length ? {action:"finish",message:"Four series from archive readings.",
     citations:["s1","s2","s3","s4"],presentation:["s1","s2","s3","s4"]} :
     {action:"tools",calls:paths.map(path=>({tool:"weather-summary",args:{path}}))}}),
   read:async(_endpoint,params)=>{
     const query=JSON.parse(params.dailyAggregate);
     expect(query).toMatchObject({monthOfYear:true,from:"1940-01-01",until:"2026-12-17"});
     const v=specs.find(([op,field])=>op===query.operation && field===query.field)[2];
     return {dailyAggregate:{value:v,comparable:1,days:10,first:"2024-01-01",last:"2024-01-01",
       monthRows:[{month:1,value:v,comparable:1}]}};
   },
 });
 const charts=chartsFromWeatherEvidence(question,result.tiles);
 expect(charts).toHaveLength(1);
 expect(charts[0]).toMatchObject({kind:"line",series:[
   {name:"Average high temperature",unit:"°F"},{name:"Average low temperature",unit:"°F"},
   {name:"Highest high temperature",unit:"°F"},{name:"Lowest low temperature",unit:"°F"},
 ]});
 expect(charts[0].series.map(x=>x.values.slice(0,2))).toEqual([[50,null],[32,null],[68,null],[14,null]]);
});

it("retries a malformed final without losing the already completed tool result", async()=>{
  const path="/stats/max/high/f/past/last-year";
  const calls=[];
  const result=await executeAskWorkflow({question:"Research the hottest day last year",today:"2026-12-18",selected:"2026-12-18",model:"fixture",
    signal:new AbortController().signal,
    decide:async req=>{
      calls.push(req);
      if(!req.evidence.length)return {status:"ready",decision:{action:"tool",tool:"weather-summary",args:{path}}};
      if(!req.feedback)throw Object.assign(Error("Malformed final"),{askStatusCode:422});
      return {status:"ready",decision:{action:"finish",message:"The measured high was 50°F.",citations:["s1"]}};
    },
    read:async()=>({dailyAggregate:{value:10,comparable:20,days:365,date:"2025-07-10"}})});
  expect(calls[2]).toMatchObject({feedback:"repair-tool-decision",evidence:[{id:"s1",result:{value:10}}]});
  expect(result.steps).toMatchObject([{status:"found",path}]);
});

it("requires an actual applied circle before finishing an on-screen annotation request",async()=>{
 const question="circle your favorite forecast day on the map and tell me why";
 const snapshot={targets:["grid","date"],dates:["2026-12-19"],cells:[
   {date:"2026-12-19",lead:-1,reading:"forecast",label:"Clear · High 52°F"}
 ],visibleCount:1};
 const applied=vi.fn(()=>true);
 const decisions=[];
 const result=await executeAskWorkflow({...base,question,ui:{inspect:()=>snapshot,apply:applied},
   decide:async ctx=>{
     decisions.push(ctx);
     if(!ctx.evidence.length)return decide({action:"tool",tool:"inspect-ui",args:{target:"grid"}});
     if(ctx.feedback==="apply-visible-annotation")return decide({action:"tool",tool:"annotate-ui",args:{target:"date",date:"2026-12-19",effect:"circle"}});
     return decide({action:"finish",citations:["s1"],message:"Saturday looks clear and warmer."});
   }});
 expect(decisions[2].feedback).toBe("apply-visible-annotation");
 expect(applied).toHaveBeenCalledExactlyOnceWith({target:"date",date:"2026-12-19",effect:"circle"});
 expect(result.steps.at(-1)).toMatchObject({status:"found",annotation:{date:"2026-12-19",effect:"circle"}});
});

it("runs generic UI scripts and does not claim a live change until the browser applies one",async()=>{
 const request="Make the on-screen heading slide up and down";
 const script="const [h]=await dom.query('h1'); return dom.animate(h.id,[{transform:'translateY(0px)'},{transform:'translateY(-20px)'}]);";
 const ui={script:vi.fn(async()=>({status:"complete",changed:1,value:{playState:"running"}}))};
 const seen=[];
 const result=await executeAskWorkflow({...base,ui,question:request,decide:async ctx=>{
  seen.push(ctx);
  if(ctx.feedback==="apply-dom-change")return decide({action:"tool",tool:"dom-script",args:{code:script}});
  return decide({action:"finish",message:"The heading is animated.",citations:ctx.evidence.length ? ["s1"] : []});
 }});
 expect(wantsAskWorkflow(request)).toBe(true);
 expect(seen[1].feedback).toBe("apply-dom-change");
 expect(ui.script).toHaveBeenCalledWith(script,expect.any(AbortSignal));
 expect(result.steps).toMatchObject([{tool:"dom-script",status:"found",changes:1}]);
});

it("keeps a viewport correction in the current chat and requires proof of editing the viewport",async()=>{
 const request="no i mean the full screen";
 const recent=[JSON.stringify({priorAsk:"make it snow on screen"})];
 expect(wantsViewportEdit(request,recent)).toBe(true);
 expect(wantsViewportEdit(request,[])).toBe(false);
 expect(wantsViewportEdit("is there a full screen mode?",recent)).toBe(false);
 expect(wantsViewportEdit("paint confetti across the whole page",[])).toBe(true);
 const script=vi.fn().mockResolvedValueOnce({status:"complete",changed:1,viewportChanges:0})
   .mockResolvedValueOnce({status:"complete",changed:2,viewportChanges:2});
 let calls=0;
 const result=await executeAskWorkflow({...base,question:request,recent,ui:{script},decide:async ({feedback})=>{
  calls++;
  if(calls===1 || feedback==="apply-dom-change")
   return decide({action:"tool",tool:"dom-script",args:{code:calls===1 ? "/* card */" : "/* overlay */"}});
  return decide({action:"finish",message:"Animation applied.",citations:[calls>2 ? "s2" : "s1"]});
 }});
 expect(result.message).toBe("Animation applied.");
 expect(result.steps.map(step=>step.viewportChanges)).toEqual([0,2]);
});

it("describes a rejected plan without exposing model text and does not call tools", async()=>{
  const decide=vi.fn(async()=>({status:"invalid",issue:"tool-arguments",extra:"provider output never displayed"}));
  const read=vi.fn();
  const result=await executeAskWorkflow({...base,decide,read});
  expect(result.message).toMatch(/invalid weather filters/);
  expect(result.message).not.toMatch(/provider output/);
  expect(decide).toHaveBeenCalledTimes(3);
  expect(read).not.toHaveBeenCalled();
});


it("runs Groq decisions through typed archive handling and calculates the result without a third call",async()=>{
  const calls=[];
  const groq=createAskGroqConnection(async (_url,init)=>{
    const body=JSON.parse(init.body), context=JSON.parse(body.messages[1].content);
    expect(body.tool_choice).toBe("required");
    calls.push(context);
    const measured=context.evidence.length;
    const decision=measured===2 ? {message:"Jan 16 reached 37.4°F. Jan 15 reached 32°F.",citations:["s1","s2"],presentation:["s1","s2"]}
      : {date:measured ? "2024-01-16" : "2024-01-15",source:"observed"};
    return Response.json({choices:[{finish_reason:"tool_calls",message:{role:"assistant",tool_calls:[
      {type:"function",function:{name:measured===2 ? "finish_weather_answer" : "weather_day",arguments:JSON.stringify(decision)}},
    ]}}]});
  },"fixture-test-key");
  const read=vi.fn(async (endpoint,args)=>{
    expect(endpoint).toBe("homePastWeather");
    expect(args.observationSource).toBe("station");
    return {days:[{date:args.end,kind:"station",high:args.end.endsWith("15") ? 0 : 3,source:"Fixture station"}]};
  });
  const result=await executeAskWorkflow({...base,question:"Compare the measured highs on 2024-01-15 and 2024-01-16 here.",read,decide:groq.workflow});
  expect(calls).toHaveLength(2);
  expect(calls[1].evidence.map(row=>[row.id,row.result.high])).toEqual([["s1",0]]);
  expect(result.message).toMatch(/37.4°F/);
  expect(result.tiles.map(tile=>tile.rawValue)).toEqual([32,37.4]);
  expect(read).toHaveBeenCalledTimes(2);
});

it("compares upcoming days using the real forecast reader contract and clearly labeled evidence",async()=>{
  const dates=["2026-12-19","2026-12-20"];
  const request={action:"tools",calls:dates.map(date=>({tool:"weather-day",args:{date,source:"forecast"}}))};
  expect(validateWorkflowDecision(request,base.today)).toEqual(request);
  expect(validateWorkflowDecision({action:"tool",tool:"weather-day",args:{date:"2025-12-19",source:"forecast"}},base.today)).toBeNull();
  const read=vi.fn(async()=>({source:"Forecast fixture",days:dates.map((date,i)=>({date,high:3+i,condition:"snow"})),
    hours:dates.map((date,i)=>({time:date+"T16:00",temperature:0,rainMm:0,snowfallCm:i,windKmh:14}))}));
  const result=await executeAskWorkflow({...base,question:"Compare the forecasts for these two days.",read,decide:async({evidence})=>{
    if(!evidence.length)return decide(request);
    expect(evidence.map(row=>[row.result.kind,row.result.hours[0][4]])).toEqual([["forecast",0],["forecast",1]]);
    return decide({action:"finish",message:"The second date is forecast to be warmer.",citations:["s1","s2"]});
  }});
  expect(read).toHaveBeenCalledExactlyOnceWith("homeForecast",{},base.signal);
  expect(result.tiles.map(tile=>tile.source)).toEqual(["Forecast","Forecast"]);
});

it("calculates both measured highs and the difference even when Groq cites one and gets the math wrong",async()=>{
  const days=["2024-01-01","2024-01-02"];
  const question="Compare the measured highs on January 1, 2024 and January 2, 2024.";
  const read=async (_endpoint,args)=>({days:[{date:args.end,kind:"station",high:args.end===days[0] ? 5 : 10}]});
  const day=index=>decide({action:"tool",tool:"weather-day",args:{date:days[index],source:"observed"}});
  const planner=async ({evidence,feedback})=>!evidence.length ? day(0)
    : feedback==="check-compared-dates" ? day(1)
      : decide({action:"finish",message:"January 2 was warmer by 40°F",citations:["s1"]});
  const result=await executeAskWorkflow({...base,question,read,decide:planner});
  expect(result.message).toBe("Jan 1, 2024: 41°F; Jan 2, 2024: 50°F. Jan 2, 2024 was warmer by 9°F.");
  const missing=await executeAskWorkflow({...base,question,decide:planner,read:(endpoint,args)=>args.end===days[1] ? {days:[]} : read(endpoint,args)});
  expect(missing.message).toMatch(/41°F.*couldn’t verify.*Jan 2.*can’t compare/);
  expect(missing.message).not.toMatch(/warmer|40°F/);
});


it("preserves verified hourly weather when Groq is throttled after the data lookup",async()=>{
  const query={action:"tool",tool:"weather-day",args:{date:"2026-12-19",source:"forecast"}};
  const decideNext=vi.fn().mockResolvedValueOnce(decide(query))
    .mockRejectedValueOnce(Object.assign(new Error("fixture throttle"),{askStatusCode:429}));
  const result=await executeAskWorkflow({...base,question:"Would a picnic tomorrow around 2 p.m. be a good idea?",
    decide:decideNext,read:async()=>({days:[{date:"2026-12-19",high:2,low:-2}],
      hours:[{time:"2026-12-19T14:00",temperature:-1,condition:"snow",windKmh:16,rainMm:0,snowfallCm:2.54}]}),
  });
  expect(result.message).toBe("2026-12-19 at 2:00 p.m. (Forecast): 30.2°F, snow, 9.94 mph wind, 0 in rain, 1 in snow. Groq couldn’t finish its summary.");
  expect(result.steps[0]).toMatchObject({tool:"weather-day",status:"found"});
});

it("restricts the next turn to an answer after Groq repeats an already completed lookup",async()=>{
  const decision=decide({action:"tool",tool:"weather-day",args:{date:"2026-12-19",source:"forecast"}});
  let total=0;
  const read=vi.fn(async()=>({days:[{date:"2026-12-19",high:2}]}));
  const found=await executeAskWorkflow({...base,question:"Research tomorrow's forecast.",read,decide:async ctx=>{
    total++;
    if(total<=2) return decision;
    expect(ctx.finishOnly).toBe(true);
    return decide({action:"finish",message:"Tomorrow’s forecast high is about 36°F.",citations:["s1"]});
  }});
  expect(read).toHaveBeenCalledTimes(1);
  expect(found.message).toBe("Tomorrow’s forecast high is about 36°F.");
});


it("sends ordinary future advice requests to evidence tools rather than merely opening a forecast grid",()=>{
  expect(wantsAskWorkflow("Is tomorrow around 2 p.m. a good time for a picnic?")).toBe(true);
  expect(wantsAskWorkflow("Show tomorrow's forecast.")).toBe(false);
});

it("does not show a weather number when every checked source lacked data",async()=>{
  const result=await executeAskWorkflow({...base,question:"What was the coldest observed temperature here last winter?",
    read:async()=>({days:[]}),
    decide:async({evidence})=>decide(evidence.length ?
      {action:"finish",message:"It was −12°F on January 15.",citations:[]} :
      {action:"tool",tool:"weather-day",args:{date:"2026-01-15",source:"observed"}})});
  expect(result.steps[0].status).toBe("missing");
  expect(result.message).toContain("couldn’t verify");
  expect(result.message).not.toContain("12°F");
});

it("never substitutes forecasts from an adjacent weekday for specifically requested weekdays",async()=>{
  const question="Would Tuesday or Wednesday be better for a short swim, based on the wind forecast?";
  const today="2026-07-06";
  const plan=vi.fn(async({evidence})=>decide(evidence.length ?
    {action:"finish",message:"Tuesday is better.",citations:["s1"]} :
    {action:"tool",tool:"weather-day",args:{date:"2026-07-09",source:"forecast"}}));
  const answer=await executeAskWorkflow({...base,question,today,selected:today,decide:plan,read:async()=>({days:[{date:"2026-07-09",high:22}]})});
  expect(answer.steps[0]).toMatchObject({date:"2026-07-09",status:"found"});
  expect(plan.mock.calls.at(-1)[0].feedback).toBe("check-requested-dates");
  expect(answer.message).toContain("2026-07-07, 2026-07-08");
  expect(answer.message).not.toContain("Tuesday is better");
});

it("routes natural dated weather comparisons to a tool instead of a view-only plan",()=>{
  expect(wantsAskWorkflow("Which is windier on Monday or Tuesday at 4 pm? Check any rain at the same hours.")).toBe(true);
  expect(wantsAskWorkflow("Why is falling snow white?")).toBe(false);
});

it("batches explicit local forecast dates once the model chooses the weather tool",async()=>{
  const today="2026-07-06";
  const q="Which of Tuesday and Friday will be more pleasant here at 4 p.m.? Compare the weather forecast.";
  const dates=["2026-07-07","2026-07-10"];
  const planner=vi.fn(async({evidence,finishOnly})=>{
    if(!evidence.length)return decide({action:"tool",tool:"weather-day",args:{date:dates[0],source:"forecast"}});
    expect(finishOnly).toBe(true);
    expect(evidence.map(row=>row.result.date)).toEqual(dates);
    return decide({action:"finish",message:"The two afternoon forecasts were checked.",citations:evidence.map(row=>row.id)});
  });
  const read=vi.fn(async()=>({days:dates.map((date,i)=>({date,hourly:[{time:date+"T16:00",temperature:20+i,snowfallCm:0,gustKmh:21+i}]}))}));
  const result=await executeAskWorkflow({...base,question:q,today,selected:today,decide:planner,read});
  expect(read).toHaveBeenCalledTimes(1);
  expect(planner).toHaveBeenCalledTimes(2);
  expect(result.steps.map(step=>step.reading)).toEqual([expect.stringMatching(/16:00.*68°F.*gusts/),expect.stringMatching(/16:00.*69.8°F.*gusts/)]);
  expect(result.message).toContain("two afternoon forecasts");
});

it("keeps live stamped gusts when daily hourly data is stored as anonymous tuples",async()=>{
  const date="2026-07-08";
  const result=await executeAskWorkflow({...base,today:"2026-07-06",question:"What is the wind gust forecast on Wednesday at 4 p.m. here?",
    read:async()=>({days:[{date,high:25,hourly:Array.from({length:24},(_,i)=>i===16?[23,2.54,0,32,999]:[null,null,null,null])}],
      hours:[{time:date+"T16:00:00.000",temperature:23,gustKmh:48.28032,rainMm:0,snowfallCm:0}]}),
    decide:async({evidence})=>{
      if(!evidence.length)return decide({action:"tool",tool:"weather-day",args:{date,source:"forecast"}});
      expect(evidence[0].result.hours).toEqual([[date+"T16:00","",23,2.54,0,32,48.28]]);
      return decide({action:"finish",message:"Gusts of 30 mph are forecast at 4 p.m.",citations:[evidence[0].id]});
    }});
  expect(result.steps[0].reading).toMatch(/16:00.*73.4°F.*0.1 in rain.*gusts 30 mph/);
  expect(result.message).toContain("30 mph");
});

it("uses separate strict Groq schemas for a dated lookup and cited synthesis",async()=>{
  const {groqPlannerWire}=await import("./groq-planner-format.js");
  const {homeAskWorkflowInput}=await import("./home-ask-workflow-plan.js");
  const request={question:"Is it better to go here on Tuesday or Thursday at 5 p.m., judging by the forecast?",today:"2026-07-06",selected:"2026-07-06",allowCloud:true,evidence:[]};
  const first=groqPlannerWire(homeAskWorkflowInput(request));
  expect(first.tools).toBeUndefined();
  expect(first.response_format.json_schema).toMatchObject({strict:true,schema:{properties:{date:{enum:["2026-07-07","2026-07-09"]}}}});
  const last=groqPlannerWire(homeAskWorkflowInput({...request,finishOnly:true,evidence:[{id:"s1",tool:"weather-day",result:{status:"found"}}]}));
  expect(last.response_format.json_schema).toMatchObject({strict:true,schema:{properties:{references:{items:{enum:["s1"]}}}}});
});

it("keeps both sides and the recommendation in a normal-length weather answer",async()=>{
  const first="Tuesday’s forecast has light drizzle and a cooler start. Winds stay steady through early afternoon and the hourly precipitation total is small. Temperatures slowly rise, but the stronger gusts still make the exposed portions less comfortable.";
  const second="Thursday is milder with calmer gusts around midday and a smaller chance of rain in that hour. For that reason I would choose Thursday, while leaving the usual buffer for a forecast change.";
  const result=await executeAskWorkflow({...base,question:"Compare forecasts as a weather summary.",
    read:async()=>({days:[{date:"2026-12-19",high:6}]}),
    decide:async({evidence})=>decide(evidence.length ?
      {action:"finish",message:first+"\n\n"+second,citations:[evidence[0].id]} :
      {action:"tool",tool:"weather-day",args:{date:"2026-12-19",source:"forecast"}})});
  expect(result.message).toBe(first+"\n\n"+second);
});

it("uses the provider’s comparison criterion but computes the result and values from cited weather data", async()=>{
  const {groqDecisionOutput}=await import("./groq-planner-format.js");
  const date=["2026-07-07","2026-07-09"], today="2026-07-06";
  const read=async()=>({days:date.map((d,i)=>({date:d,hourly:[{time:d+"T16:00",temperature:21+i,rainMm:0,snowfallCm:0,gustKmh:20-5*i}]}))});
  const result=await executeAskWorkflow({...base,today,selected:today,read,question:"Should I walk here on Tuesday or Thursday at 4 p.m.? Which has lower gusts and what are the forecasts?",
    decide:async({evidence})=>decide(evidence.length ? JSON.parse(groqDecisionOutput({finish_reason:"stop",message:{role:"assistant",content:'{"criterion":"lowest_gusts","references":["s1","s2"]}'}},null,{json_schema:{name:"dated_hour_comparison"}})) :
      {action:"tool",tool:"weather-day",args:{date:date[0],source:"forecast"}})});
  expect(result.comparison).toBe(true);
  expect(result.message).toMatch(/Thursday, Jul 9 has the lower gusts/);
  expect(result.message).toMatch(/Tuesday, Jul 7.*69.8°F.*gusts 12.43 mph/);
  expect(result.message).toMatch(/Thursday, Jul 9.*71.6°F.*gusts 9.32 mph/);
  expect(result.tiles).toEqual([
    expect.objectContaining({date:date[0],value:"12.43",unit:"mph",label:"4:00 PM · gusts"}),
    expect.objectContaining({date:date[1],value:"9.32",unit:"mph",card:{view:"forecast",date:date[1]}}),
  ]);
});

it("does not allow prose-only answers to natural comparative weather language",()=>{
  expect(wantsAskWorkflow("Would a wet and windy afternoon here on Tuesday be worse than Wednesday?")).toBe(true);
  expect(wantsAskWorkflow("Explain why gusts can suddenly get stronger.")).toBe(false);
});
