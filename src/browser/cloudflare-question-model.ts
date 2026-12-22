import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { boundedBytes } from "../weather/provider-archive-port.js";

export const cloudflareAskPath = "/api/ask/cloudflare";
export const cloudflareAskLabel = "Workers AI";
const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { status, askStatusCode: status, code: "ask_browser_model" });
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function cloudflareAskEndpoint(raw = "", origin = globalThis.location?.origin) {
  const url = new URL(raw.trim() || cloudflareAskPath,origin);
  const local = ["127.0.0.1","localhost","[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username || url.password || url.hash || url.search)
    throw new Error("Use a Cloudflare Worker HTTPS address.");
  if (url.pathname === "/") url.pathname=cloudflareAskPath;
  if (url.pathname !== cloudflareAskPath) throw new Error("Use the Cloudflare weather route " + cloudflareAskPath + ".");
  return url.href;
}

function options(url:string,signal:AbortSignal):RequestInit {
  return { credentials:new URL(url).origin===globalThis.location?.origin ? "same-origin" : "omit", redirect:"error", cache:"no-store", referrerPolicy:"no-referrer",signal,
    headers:{ Accept:"application/json" } };
}
async function readCloudflareObject(response:Response, max:number) {
  if (!response.ok || !response.body) {
    if(response.status===429 && response.body){
      const text=await boundedBytes(response.body,1024).then(bytes=>new TextDecoder().decode(bytes),()=>"");
      let data:unknown; try{data=JSON.parse(text);}catch{}
      if(object(data) && data.code==="worker_request_limit")
        throw fail(429,"This private Worker’s configured request limit was reached.");
      throw fail(429,"Cloudflare Workers AI is rate-limited. Exact weather searches still work.");
    }
    await response.body?.cancel().catch(()=>{});
    throw fail(response.ok ? 503 : response.status,
      "The Cloudflare weather endpoint is not available.");
  }
  if(!/^application\/json\b/i.test(response.headers.get("content-type") ?? "")) {
    await response.body.cancel().catch(()=>{});
    throw fail(404,"No Cloudflare weather endpoint was found.");
  }
  try {
    const value:unknown=JSON.parse(new TextDecoder().decode(await boundedBytes(response.body,max)));
    if(object(value)) return value;
  } catch { /* No raw worker output or credential is exposed. */ }
  throw fail(422,"Cloudflare didn’t return a usable weather plan.");
}

export async function cloudflareAskReady(url:string,signal:AbortSignal,transport:typeof fetch=fetch) {
  const result=await readCloudflareObject(await transport(url,options(url,signal)),1024);
  return result.available===true;
}

export async function interpretCloudflareQuestion(input:ParserRequest,url:string,signal:AbortSignal,transport:typeof fetch=fetch) {
  if(input.name!=="weather_card_intent" && input.name!=="weather_workflow_decision")
    throw fail(400,"Cloudflare is configured for weather questions.");
  // Only validated planner input leaves the tab; not a system prompt, token,
  // endpoint name, model name, or arbitrary tool definition.
  const result=await readCloudflareObject(await transport(url,{
    ...options(url,signal),method:"POST",headers:{Accept:"application/json","Content-Type":"application/json"},
    body:JSON.stringify({name:input.name,input:{question:input.input.question,today:input.input.today}}),
  }),32768);
  if(!object(result.output) || JSON.stringify(result.output).length>(input.name==="weather_workflow_decision" ? 8192 : 4096))
    throw fail(422,"Cloudflare didn’t return a usable weather plan.");
  return result.output;
}
