import {expect,it,vi} from "vitest";
import {cloudflareAskEndpoint,cloudflareAskPath,cloudflareAskReady,interpretCloudflareQuestion} from "./cloudflare-question-model.js";
const input={name:"weather_card_intent" as const,instructions:"Not sent",schema:{secret:"not sent"},input:{question:"Show tomorrow’s forecast",today:"2026-12-21"}};
const signal=new AbortController().signal;
it("accepts the same-origin route or a Worker origin and validates the route path",()=>{
  expect(cloudflareAskEndpoint("","https://preview.example")).toBe("https://preview.example"+cloudflareAskPath);
  expect(cloudflareAskEndpoint("https://worker.example")).toBe("https://worker.example"+cloudflareAskPath);
  for(const bad of ["http://worker.example","https://user:secret@worker.example","https://worker.example/?token=x","https://worker.example/else"])
    expect(()=>cloudflareAskEndpoint(bad)).toThrow();
});
it("checks readiness and posts only the typed input, with no browser provider key",async()=>{
  const url="https://worker.example"+cloudflareAskPath;
  const transport=vi.fn(async(_url: RequestInfo|URL,init?:RequestInit)=>init?.method==="POST" ? Response.json({output:{view:"forecast"}}) : Response.json({available:true}));
  expect(await cloudflareAskReady(url,signal,transport)).toBe(true);
  expect(await interpretCloudflareQuestion(input,url,signal,transport)).toEqual({view:"forecast"});
  const request=transport.mock.calls[1]?.[1];
  if(!request) throw new Error("Expected a second request with fetch options");
  expect(request.credentials).toBe("omit");
  expect(new Headers(request.headers).has("authorization")).toBe(false);
  expect(JSON.parse(String(request.body))).toEqual({name:input.name,input:input.input});
});
it("handles an unconfigured static site and rejects malformed or throttled answers",async()=>{
  const url="https://worker.example"+cloudflareAskPath;
  await expect(cloudflareAskReady(url,signal,async()=>new Response("<html>",{headers:{"Content-Type":"text/html"}}))).rejects.toMatchObject({status:404});
  await expect(interpretCloudflareQuestion(input,url,signal,async()=>Response.json({output:"bad"}))).rejects.toMatchObject({status:422});
  await expect(interpretCloudflareQuestion(input,url,signal,async()=>Response.json({}, {status:429}))).rejects.toMatchObject({status:429});
});
