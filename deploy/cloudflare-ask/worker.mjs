import {homeAskModelInput} from "../../public/home-ask-model-input.js";
import {homeAskWorkflowInput,validateWorkflowDecision} from "../../public/home-ask-workflow-plan.js";
import {validateAskCard} from "../../public/home-ask-intent.js";
import {validAskPrompt} from "../../public/home-ask-language.js";

const MODEL="@cf/openai/gpt-oss-20b";
const PATH="/api/ask/cloudflare";
const MAX_BODY=16_384;
const WEATHER_TOOLS=new Set(["weather-day","weather-summary"]);
const object=x=>x && typeof x==="object" && !Array.isArray(x);
const keys=(x,allow)=>object(x) && Object.keys(x).every(k=>allow.includes(k));
const date=x=>typeof x==="string" && /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(Date.parse(x)).toISOString().slice(0,10)===x;

function allowedOrigin(s){
  try {
    const url=new URL(s);
    return (url.protocol==="https:" || url.protocol==="http:" && ["localhost","127.0.0.1","[::1]"].includes(url.hostname)) && s===url.origin ? url.origin : null;
  }catch{return null;}
}
function json(status,data,origin,extra={}){
  return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Vary":"Origin",
    ...(origin ? {"Access-Control-Allow-Origin":origin}:{}),...extra}});
}
async function body(request){
  if(!request.body || Number(request.headers.get("Content-Length"))>MAX_BODY)return null;
  const reader=request.body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,text="";
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)return JSON.parse(text+decoder.decode());
      size+=value.byteLength;
      if(size>MAX_BODY)return null;
      text+=decoder.decode(value,{stream:true});
    }
  }catch{return null;}finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
function build(raw){
  if(!keys(raw,["name","input"]) || !keys(raw.input,["question","today"]) || !date(raw.input.today) ||
    typeof raw.input.question!=="string" || raw.input.question.length>14_000)return null;
  let details;
  try{details=JSON.parse(raw.input.question);}catch{return null;}
  const today=raw.input.today;
  if(!object(details) || !validAskPrompt(details.question) || !date(details.selected))return null;
  if(raw.name==="weather_card_intent"){
    if(!keys(details,["question","selected","previous","recent","repair"]))return null;
    const plan=homeAskModelInput(details.question,today,details.selected,details.previous,details.recent,details.repair);
    return {plan, check: output=>validateAskCard(output,today)};
  }
  if(raw.name==="weather_workflow_decision"){
    if(!keys(details,["question","today","selected","evidence","finishOnly","temperatureUnit","recent","feedback","forecastCalendar","requiredForecastDates"]) ||
      details.today!==today || !Array.isArray(details.evidence) ||
      details.evidence.some(item=>!object(item)||!WEATHER_TOOLS.has(item.tool)))return null;
    const {forecastCalendar: _untrustedCalendar,requiredForecastDates: _untrustedDates,...turn}=details;
    const plan=homeAskWorkflowInput({...turn,allowCloud:true});
    if(!plan)return null;
    const check=output=>{
      const decision=validateWorkflowDecision(output,today,details.evidence,details.finishOnly);
      if(!decision)return null;
      if(decision.action==="tool" && !WEATHER_TOOLS.has(decision.tool))return null;
      if(decision.action==="tools" && decision.calls.some(call=>!WEATHER_TOOLS.has(call.tool)))return null;
      return decision;
    };
    return {plan,check};
  }
  return null;
}
function extract(reply){
  if(!object(reply))return null;
  const choice=Array.isArray(reply.choices) ? reply.choices[0] : null;
  if(choice?.finish_reason && choice.finish_reason!=="stop")return null;
  const value=choice?.message?.content ?? reply.response;
  if(object(value))return value;
  if(typeof value!=="string" || value.length>8192)return null;
  try{return JSON.parse(value);}catch{return null;}
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname!==PATH || url.search)return json(404,{error:"Not found"});
    const origin=allowedOrigin(env.ALLOWED_ORIGIN);
    if(!origin || !env.AI?.run)
      return json(503,{error:"Cloudflare Ask is not configured"});
    const supplied=request.headers.get("Origin");
    if(supplied!==origin && !(request.method==="GET" && !supplied && url.origin===origin))
      return json(403,{error:"Origin not allowed"});
    if(request.method==="OPTIONS"){
      return new Response(null,{status:204,headers:{"Vary":"Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        "Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"600"}});
    }
    if(request.method==="GET")return json(200,{available:true},origin);
    if(request.method!=="POST")return json(405,{error:"Method not allowed"},origin,{Allow:"GET, POST, OPTIONS"});
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type")??""))
      return json(415,{error:"Expected application/json"},origin);
    // Private Access is enforced at the hostname, not by an app-created
    // per-minute quota. An operator can opt into an explicit abuse backstop.
    if(env.RATE_LIMIT || env.ROUTE_LIMIT){
      const peer=request.headers.get("CF-Connecting-IP");
      if(!peer || !/^[0-9a-f.:]{2,45}$/i.test(peer))return json(403,{error:"Client context unavailable"},origin);
      try {
        if((env.RATE_LIMIT && !(await env.RATE_LIMIT.limit({key:peer})).success) ||
           (env.ROUTE_LIMIT && !(await env.ROUTE_LIMIT.limit({key:"weather-planner"})).success))
          return json(429,{error:"This private Worker’s configured request limit was reached",code:"worker_request_limit"},origin,{"Retry-After":"60"});
      } catch {return json(503,{error:"Private Worker request controls are unavailable"},origin);}
    }
    const planned=build(await body(request));
    if(!planned)return json(400,{error:"Invalid weather planning request"},origin);
    const {plan,check}=planned;
    let provider;
    try{
      provider=await env.AI.run(MODEL,{
        temperature:0, max_tokens:1536, stream:false, response_format:{type:"json_object"},
        messages:[
          {role:"system",content:plan.instructions+"\nReturn a JSON object, not Markdown. Cloudflare Ask supports only weather-day and weather-summary tools. Never return browser edits, other tools, arbitrary URLs, or code."},
          {role:"user",content:JSON.stringify(plan.input)},
        ],
      });
    }catch(error){
      if(error?.status===429 || error?.statusCode===429)return json(429,{error:"Cloudflare AI quota is temporarily unavailable"},origin,{"Retry-After":"60"});
      return json(502,{error:"Cloudflare AI could not complete the request"},origin);
    }
    const output=check(extract(provider));
    if(!output || JSON.stringify(output).length>8192)return json(422,{error:"Cloudflare AI returned an invalid weather decision"},origin);
    return json(200,{output},origin);
  },
};
