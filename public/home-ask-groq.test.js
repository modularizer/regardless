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

test("keeps session workflow credentials in the tab and checks typed decisions", async () => {
  const evidence=[{id:"s1",tool:"weather-summary",result:{date:"2025-07-10",highC:39}}];
  const tab=createAskGroqConnection(async (url,req)=>{
    if(url.endsWith("/models")) return Response.json({data:[{id:"openai/gpt-oss-20b"}]});
    assert.equal(req.headers.Authorization,"Bearer "+key);
    const body=JSON.parse(req.body);
    assert.ok(!req.body.includes(key));
    assert.deepEqual(body.response_format,{type:"json_object"});
    assert.match(body.messages[0].content,/Return exactly one JSON object, never a markdown block/);
    if(JSON.parse(JSON.parse(body.messages[1].content).question).question==="Invalid fixture")
      return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify({
        action:"tool",tool:"weather-summary",args:{path:"https://unsanctioned.invalid/"},
      })}}]});
    assert.deepEqual(JSON.parse(JSON.parse(body.messages[1].content).question).evidence,evidence);
    return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify({
      action:"finish",message:"July 10 was the hottest available day.",citations:["s1"],
    })}}]});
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
