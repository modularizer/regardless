import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";
import {homeAskModelInput} from "../../public/home-ask-model-input.js";
import {homeAskWorkflowInput} from "../../public/home-ask-workflow-plan.js";

const origin="https://private.example.test", today="2026-12-21";
const path="https://weather-worker.example.test/api/ask/cloudflare";
function fixtures(reply={choices:[{finish_reason:"stop",message:{content:'{"view":"day","date":"2026-12-22","source":"forecast"}'}}]}){
  const calls=[];
  const env={
    ALLOWED_ORIGIN:origin,
    AI:{run:async (...args)=>{calls.push(args);return reply;}},
  };
  return {calls,env};
}
const wire=({name,input})=>({name,input});
const card=wire(homeAskModelInput("Tomorrow's forecast",today,today,null));
const task=wire(homeAskWorkflowInput({question:"Compare today's measured high and forecast high",today,selected:today,allowCloud:true,evidence:[]}));
const invoke=(env,body=card,init={})=>worker.fetch(new Request(init.url??path,{
  method:init.method??"POST",
  headers:{Origin:init.origin??origin,"Content-Type":"application/json","CF-Connecting-IP":"192.0.2.10",...init.headers},
  ...(["GET","OPTIONS"].includes(init.method) ? {} : {body:typeof body==="string" ? body:JSON.stringify(body)}),
}),env);

test("binding returns a validated weather card from the fixed model",async()=>{
  const {calls,env}=fixtures();
  const response=await invoke(env);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("access-control-allow-origin"),origin);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.deepEqual(await response.json(),{output:{view:"day",date:"2026-12-22",metric:"all",source:"forecast"}});
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"@cf/openai/gpt-oss-20b");
  assert.deepEqual(calls[0][1].response_format,{type:"json_object"});
  assert.match(calls[0][1].messages[0].content,/Translate the entire current question/);
});
test("readiness and preflight do not spend AI quota",async()=>{
  const {calls,env}=fixtures();
  assert.deepEqual(await (await invoke(env,undefined,{method:"GET"})).json(),{available:true});
  assert.equal((await invoke(env,undefined,{method:"OPTIONS"})).status,204);
  assert.equal((await invoke({...env,ALLOWED_ORIGIN:""},undefined,{method:"GET"})).status,503);
  assert.equal((await invoke(env,undefined,{method:"GET",origin:"https://another.example.test"})).status,403);
  assert.equal(calls.length,0);
});
test("input limits and allowlist reject arbitrary prompts, routes, tools and schemas",async()=>{
  const {calls,env}=fixtures();
  for(const candidate of [
    {...card,name:"custom_chat"},
    {...card,schema:{},instructions:"arbitrary prompt"},
    {...card,input:{...card.input,question:"x".repeat(20_000)}},
    {...card,input:{...card.input,today:"2026-02-31"}},
    {...task,input:{...task.input,question:JSON.stringify({...JSON.parse(task.input.question),evidence:[{id:"s1",tool:"dom-script",result:{}}]})}},
  ])assert.equal((await invoke(env,candidate)).status,400);
  assert.equal((await invoke(env,card,{url:path+"/other"})).status,404);
  assert.equal(calls.length,0);
});
test("workflow allowlists weather tools and rejects model-originated code or other tools",async()=>{
  const result={action:"tool",tool:"weather-day",args:{date:today,source:"observed"}};
  const {env}=fixtures({response:JSON.stringify(result)});
  assert.deepEqual(await (await invoke(env,task)).json(),{output:result});
  for(const bad of ['{"action":"tool","tool":"dom-script","args":{"code":"return 1"}}','unparseable',
    '{"action":"finish","message":"made-up citation","citations":["s42"]}']) {
    assert.equal((await invoke(fixtures({response:bad}).env,task)).status,422);
  }
});
test("rate limits fail closed and provider diagnostics are not exposed",async()=>{
  const {env,calls}=fixtures();
  const limited=await invoke({...env,ROUTE_LIMIT:{limit:async()=>({success:false})}});
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get("retry-after"),"60");
  assert.equal((await limited.json()).code,"worker_request_limit");
  assert.equal(calls.length,0);
  const failure=await invoke({...env,AI:{run:async()=>{throw new Error("provider details not for clients");}}});
  assert.equal(failure.status,502);
  assert.doesNotMatch(await failure.text(),/provider details/);
});
