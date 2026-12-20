import { expect,it,vi } from "vitest";
import { runHostWeatherModel } from "./host-weather-model.js";
import { homeAskModelInput } from "../../public/home-ask-model-input.js";
import { validateAskCard } from "../../public/home-ask-intent.js";
import { homeAskWorkflowInput,validateWorkflowDecision } from "../../public/home-ask-workflow-plan.js";

const model="qwen2.5:1.5b",today="2026-12-18";
const provider = (content:string, doneReason="stop") => vi.fn<typeof fetch>(async (url) => {
  const route=new URL(String(url)).pathname;
  if (route==="/api/v1/cloud") return Response.json({disabled:true});
  if (route==="/api/show") return Response.json({model_info:{"general.architecture":"qwen2"},capabilities:["completion"]});
  if (route==="/api/chat") return Response.json({done:true,done_reason:doneReason,message:{role:"assistant",content}});
  throw Error("unexpected provider URL");
});
const request = (config:NonNullable<ReturnType<typeof homeAskWorkflowInput>>|ReturnType<typeof homeAskModelInput>) => ({
  name:config.name, instructions:config.instructions, schema:config.schema,question:config.input.question,
  today,workflow:config.name==="weather_workflow_decision",
});
function chatBody(transport:ReturnType<typeof provider>) {
  const last=transport.mock.calls.at(-1);
  expect(last?.[0]).toBe("http://127.0.0.1:11434/api/chat");
  return JSON.parse(String(last?.[1]?.body));
}

it("leaves more inference room for cold Qwen and validates a minimal Ollama weather-card reply",async()=>{
  const input=homeAskModelInput("When in winter 24–25 did snow top 5 inches?",today,today,null);
  const transport=provider('{"view":"search","path":"/snow/gt/5/in/past/from/2024-12-01/to/2025-02-28"}');
  const timeouts=vi.spyOn(AbortSignal,"timeout");
  try {
    const output=await runHostWeatherModel(request(input),transport,model);
    expect(validateAskCard(output,today)).toMatchObject({view:"search",path:"/snow/gt/5/in/past/from/2024-12-01/to/2025-02-28"});
    expect(timeouts.mock.calls).toEqual([[5000],[45000]]);
    const body=chatBody(transport);
    expect(body).toMatchObject({model,keep_alive:"5m",format:{required:["view"]},options:{num_ctx:4096,num_predict:448}});
    expect(body.messages[0].content.length).toBeLessThan(2200);
    expect(body.messages[1].content).toContain("When in winter 24–25");
  } finally { timeouts.mockRestore(); }
});

it("uses compact tool arguments for multi-call planning and preserves the actual selected model",async()=>{
  const input=homeAskWorkflowInput({question:"Chart winter snowfall and days snowed",today,selected:today,evidence:[],allowCloud:true})!;
  const winter="/past/from/2024-12-01/to/2025-02-28";
  const calls=[
    {tool:"weather-summary",args:{path:"/stats/sum/snow/in"+winter}},
    {tool:"weather-summary",args:{path:"/stats/count/snow/gt/0/in"+winter}},
  ];
  const transport=provider("```json\n"+JSON.stringify({action:"tools",calls})+"\n```");
  const raw=await runHostWeatherModel(request(input),transport,model);
  expect(validateWorkflowDecision(raw,today)).toMatchObject({action:"tools",calls});
  expect(chatBody(transport)).toMatchObject({model,format:{required:["action"]},options:{num_ctx:8192,num_predict:1200}});
});

it("reports a useful bounded response failure without exposing a partial model response",async()=>{
  const input=homeAskModelInput("Show a week's history",today,today,null);
  const transport=provider('{"view":"search","path":"private content','length');
  await expect(runHostWeatherModel(request(input),transport,model)).rejects.toThrow(/^The selected Ollama model ran out of answer space\.$/);
});

it("recovers a small Qwen's malformed first turn, calls distinct tools, and renders grounded results",async()=>{
  const {decideLocalWorkflow}=await import("./local-qwen-planner.js");
  const question="Find the hottest day last year and look up what happened there that day.";
  const bodies:Record<string,unknown>[]=[];
  const callModel=vi.fn<typeof fetch>(async (url,init)=>{
    const route=new URL(String(url)).pathname;
    if(route==="/api/v1/cloud") return Response.json({disabled:true});
    if(route==="/api/show") return Response.json({model_info:{"general.architecture":"qwen2"},capabilities:["completion"]});
    if(route!=="/api/chat") throw Error("unexpected route");
    const body=JSON.parse(String(init?.body));
    expect(body.model).toBe(model);
    const payload=JSON.parse(body.messages[1].content);
    expect(payload.question).toBe(question);
    expect(payload.evidence).toBeInstanceOf(Array);
    bodies.push(payload);
    let content;
    if (!payload.evidence.length && !payload.retry) content='{"action":"tool","tool":"weather-summary"}';
    else if (!payload.evidence.length) content=JSON.stringify({type:"tool_call",name:"weather-summary",arguments:'{"path":"/stats/max/high/f/past/year-2025"}'});
    else if (payload.evidence.length===1) {
      expect(payload.evidence[0].result.date).toBe("2025-07-10");
      content=JSON.stringify({action:"tool",tool:"web-search",query:"local weather coverage 2025-07-10"});
    } else {
      expect(payload.evidence[1].result.hits[0].title).toBe("Local heat coverage");
      content=JSON.stringify({action:"final",answer:"The hottest day was July 10. Contemporary coverage reported unusually hot weather.",citations:["s1","s2"],presentation:["s1"]});
    }
    return Response.json({done:true,done_reason:"stop",message:{role:"assistant",content}});
  });
  // Browser runtime module; its JS contract is exercised here with real tool-loop fixtures.
  const browserWorkflow="../../public/home-ask-workflow.js";
  const {executeAskWorkflow}=await import(browserWorkflow);
  const result=await executeAskWorkflow({
    question,today,selected:today,model,signal:new AbortController().signal,
    decide:async (input:Parameters<typeof homeAskWorkflowInput>[0])=>{
      const config=homeAskWorkflowInput(input)!;
      const {evidence,finishOnly}=JSON.parse(config.input.question);
      const decision=await decideLocalWorkflow(config.input.question,q=>runHostWeatherModel({...request(config),question:q},callModel,model),
        today,evidence,finishOnly);
      return decision ? {status:"ready",decision} : {status:"invalid"};
    },
    read:async()=>({dailyAggregate:{value:38,date:"2025-07-10",comparable:365,days:365,unfilled:0}}),
    publicSearch:async()=>({status:"ready",results:[{title:"Local heat coverage",url:"https://example.org/heat"}]}),
  });
  expect(bodies.map(payload=>[Boolean(payload.retry),(payload.evidence as unknown[]).length]))
    .toEqual([[false,0],[true,0],[false,1],[false,2]]);
  expect(result.steps.map(({status,tool}:{status:string;tool:string})=>[status,tool]))
    .toEqual([["found","weather-summary"],["found","web-search"]]);
  expect(result.message).toContain("The hottest day was July 10");
  expect(result.sources).toMatchObject([{title:"Local heat coverage"}]);
  expect(result.tiles).toMatchObject([{date:"2025-07-10"}]);
});

it("does not turn alternate syntax into permission for unsupported tools or fabricated citations",async()=>{
  const {normalizeLocalWorkflow}=await import("./local-qwen-planner.js");
  expect(normalizeLocalWorkflow({type:"tool_call",name:"shell",arguments:{cmd:"ls"}},today,[])).toBeNull();
  expect(normalizeLocalWorkflow({name:"web-search",query:"find 123 Example Street"},today,[])).toBeNull();
  expect(normalizeLocalWorkflow({answer:"Made something up.",citations:["s99"]},today,[])).toBeNull();
});

it("surfaces completed results if the local model fails to synthesize them twice",async()=>{
  const {decideLocalWorkflow}=await import("./local-qwen-planner.js");
  const evidence=[{id:"s1",tool:"weather-summary" as const,result:{status:"found",date:"2025-07-10"}}];
  const model=vi.fn(async()=>({action:"finish",message:"Wrong link https://invalid.test"}));
  const result=await decideLocalWorkflow(JSON.stringify({question:"Research last year",evidence}),model,today,evidence,false);
  expect(model).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({action:"finish",presentation:["s1"],citations:["s1"]});
  expect(result?.action==="finish" && result.message).toContain("couldn’t summarize");
});

it("does not carry a prior chat or a fixed 50-winter example into a fresh Ollama request",async()=>{
 const transport=provider('{"view":"search","path":"/stats/count/snow/gt/0/in/past/this-year"}');
 const config=homeAskModelInput("how many snow days so far this year",today,today,null,[]);
 await runHostWeatherModel(request(config),transport,model);
 const messages=chatBody(transport).messages;
 expect(JSON.stringify(messages)).not.toContain("50-winters");
 expect(JSON.stringify(messages)).not.toContain("priorAsk\\\":");
 expect(JSON.stringify(messages)).toContain("how many snow days so far this year");
});
