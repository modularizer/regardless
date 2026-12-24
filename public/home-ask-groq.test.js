import assert from "node:assert/strict";
import { test } from "vitest";
import { createAskGroqConnection } from "./home-ask-groq.js";
const key = "gsk_fixture-key";
const view = {view:"forecast", date:null, lead:null, path:null, metric:"all", source:"auto", message:null};
const payload = { question:"What weather should we look at?", today:"2026-12-18", selected:"2026-12-18", previous:null, allowCloud:true, latitude:45 };
test("authenticates with catalog GET, submits only the bounded planner payload", async () => {
  const requests = [];
  const tab = createAskGroqConnection(async (url, req) => {
    requests.push({url, req});
    assert.equal(req.redirect, "error");
    assert.equal(req.credentials, "omit");
    assert.equal(req.headers.Authorization, "Bearer " + key);
    if (url.endsWith("/models")) return Response.json({data:[{id:"openai/gpt-oss-20b"}]});
    assert.equal(url,"https://api.groq.com/openai/v1/chat/completions");
    const body = JSON.parse(req.body);
    assert.equal(body.model,"openai/gpt-oss-20b");
    assert.equal(body.response_format.json_schema.strict,true);
    assert.equal(body.messages.length,2);
    assert.ok(!req.body.includes(key));
    assert.ok(!req.body.includes("latitude"));
    return Response.json({choices:[{finish_reason:"stop", message:{role:"assistant", content:JSON.stringify(view)}}]});
  });
  assert.equal(tab.model(),null);
  assert.deepEqual(await tab.plan(payload),{status:"unconfigured"});
  assert.equal((await tab.connect(key)).id,"session-groq");
  assert.equal(requests.length,1);
  assert.deepEqual(await tab.plan({...payload,allowCloud:false}),{status:"invalid"});
  assert.equal(requests.length,1);
  assert.deepEqual(await tab.plan(payload),{status:"ready",card:{view:"forecast"}});
  tab.disconnect();
  assert.equal(tab.model(),null);
});
test("rejects bad credentials and verified keys that do not have model access", async () => {
  for (const [response, error] of [[new Response(null,{status:401}),/didn’t accept/],[Response.json({data:[]}),/doesn’t have access/]]) {
    const tab = createAskGroqConnection(async () => response);
    await assert.rejects(tab.connect(key),error);
    assert.equal(tab.model(),null);
  }
});
test("cannot resurrect a disconnected tab after an in-flight authentication", async () => {
  let resolve;
  const tab = createAskGroqConnection(async () => new Promise(r=>{resolve=r;}));
  const pending = tab.connect(key);
  tab.disconnect();
  resolve(Response.json({data:[{id:"openai/gpt-oss-20b"}]}));
  await assert.rejects(pending,{name:"AbortError"});
  assert.equal(tab.model(),null);
});

const toolReply=(decision,name="finish_weather_answer")=>Response.json({choices:[{finish_reason:"tool_calls",message:{
  role:"assistant",tool_calls:[{type:"function",function:{name,arguments:JSON.stringify(decision)}}],
}}]});

test("keeps session workflow credentials in the tab and checks typed decisions", async () => {
  const evidence=[{id:"s1",tool:"weather-summary",result:{date:"2025-07-10",highC:39}}];
  const tab=createAskGroqConnection(async (url,req)=>{
    if(url.endsWith("/models")) return Response.json({data:[{id:"openai/gpt-oss-20b"}]});
    assert.equal(req.headers.Authorization,"Bearer "+key);
    const body=JSON.parse(req.body);
    assert.ok(!req.body.includes(key));
    assert.equal(body.response_format,undefined);
    assert.equal(body.tools.at(-1).function.name,"finish_weather_answer");
    const context=JSON.parse(body.messages[1].content);
    if(context.question==="Invalid fixture")
      return toolReply({path:"https://unsanctioned.invalid/"},"weather_summary");
    assert.deepEqual(context.evidence,evidence);
    return toolReply({message:"July 10 was the hottest available day.",citations:["s1"]});
  });
  await tab.connect(key);
  assert.deepEqual(await tab.workflow({question:"What was the hottest day?",today:payload.today,selected:payload.today,
    allowCloud:true,evidence,finishOnly:true}),{status:"ready",decision:{
      action:"finish",message:"July 10 was the hottest available day.",citations:["s1"],
    }});
  assert.deepEqual(await tab.workflow({question:"Invalid fixture",today:payload.today,selected:payload.today,
    allowCloud:true,evidence}),{status:"invalid",issue:"tool-arguments"});
});

test("labels invalid workflow inputs without contacting Groq", async () => {
  let calls=0;
  const transport = async()=>{calls++;};
  const groq = createAskGroqConnection(transport, "fixture-test-key");
  assert.deepEqual(await groq.workflow({ today:"no date" }),{status:"invalid",issue:"workflow-input"});
  assert.equal(calls,0);
});


test("rejects other functions and classifies invalid generated arguments without echoing their contents", async()=>{
  const input={question:"Fixture question",today:payload.today,selected:payload.today,allowCloud:true,evidence:[]};
  const unexpected=createAskGroqConnection(async()=>toolReply({action:"finish"},"wrong_function"),key);
  await assert.rejects(unexpected.workflow(input),{askStatusCode:422});
  const rejected=createAskGroqConnection(async()=>Response.json({error:{code:"tool_use_failed",message:"do-not-expose"}},{status:400}),key);
  await assert.rejects(rejected.workflow(input),{askStatusCode:422,message:"Groq didn’t return a valid decision."});
});

test("offers a batched date tool but no unrelated UI or web tools on a weather-only question",async()=>{
  const groq=createAskGroqConnection(async (_url,init)=>{
    const req=JSON.parse(init.body);
    assert.ok(req.tools.some(tool=>tool.function.name==="weather_days"));
    assert.ok(!req.tools.some(tool=>/edit_|public_/.test(tool.function.name)));
    return toolReply({dates:["2024-01-15","2024-01-16"],source:"observed"},"weather_days");
  },key);
  assert.deepEqual(await groq.workflow({question:"Compare measured highs",today:payload.today,selected:payload.today,
    allowCloud:true,evidence:[]}),{status:"ready",decision:{action:"tools",calls:["2024-01-15","2024-01-16"]
      .map(date=>({tool:"weather-day",args:{date,source:"observed"}}))}});
});

test("Groq selects app controls from their own strict action schema",async()=>{
  const groq=createAskGroqConnection(async (_url,init)=>{
    const body=JSON.parse(init.body);
    assert.equal(body.response_format.json_schema.name,"weather_app_action");
    assert.ok(body.response_format.json_schema.schema.properties.action.enum.includes("knots"));
    assert.ok(!body.response_format.json_schema.schema.properties.action.enum.includes("delete-all"));
    return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:'{"action":"knots"}'}}]});
  },key);
  assert.deepEqual(await groq.plan({...payload,question:"Could you bring up the knot library for me?"}),
    {status:"ready",card:{view:"app",path:"knots"}});
});

test("the original intentionally public browser connection starts ready without visitor setup", async () => {
  const { checksum } = await import("./home-ask-checksum.js");
  let calls = 0;
  const tab = createAskGroqConnection(async (url, req) => {
    calls++;
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    // Never echo the real published credential in failure output.
    assert.ok(req.headers.Authorization === "Bearer " + checksum());
    assert.equal(JSON.parse(req.body).model, "openai/gpt-oss-20b");
    return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify(view)}}]});
  }, checksum());
  assert.equal(tab.model()?.id, "session-groq");
  assert.equal(calls, 0);
  assert.deepEqual(await tab.plan(payload), {status:"ready",card:{view:"forecast"}});
  assert.equal(calls, 1);
});
