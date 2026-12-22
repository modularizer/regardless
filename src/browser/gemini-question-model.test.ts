import { expect, it, vi } from "vitest";
import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { geminiDefaultModel, interpretGeminiQuestion } from "./gemini-question-model.js";

const key = "local-test-placeholder";
const schema = { type:"object",properties:{view:{type:"string"}},required:["view"] };
const request: ParserRequest = {
  name:"weather_card_intent",input:{question:"Forecast tomorrow?",today:"2026-12-21"},instructions:"Plan a weather query.",schema,
};
const output = (parts: Record<string,unknown>[], finishReason="STOP") =>
  Response.json({candidates:[{finishReason,content:{parts}}]});

it("uses Google's fixed REST destination and passes a credential in the header only", async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(output([{text:'{"view":"forecast"}'}]));
  await expect(interpretGeminiQuestion(request,{key,transport})).resolves.toEqual({view:"forecast"});
  const [url,init] = transport.mock.calls[0]!;
  expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/"+geminiDefaultModel+":generateContent");
  expect(init).toMatchObject({method:"POST",redirect:"error",cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",headers:{"x-goog-api-key":key}});
  expect(init?.body).not.toContain(key);
  const wire = JSON.parse(String(init?.body));
  expect(wire).toMatchObject({contents:[{role:"user",parts:[{text:JSON.stringify(request.input)}]}],
    generationConfig:{responseMimeType:"application/json",responseJsonSchema:schema}});
  expect(wire).not.toHaveProperty("tools");
});

it("accepts compact workflow decisions for the app's existing validator without submitting Google tools", async () => {
  const decision={action:"tool",tool:"weather-day",args:{date:"2026-12-22",source:"forecast"}};
  const transport = vi.fn<typeof fetch>().mockResolvedValue(output([{thought:true,text:"model scratchwork"},{text:JSON.stringify(decision)}]));
  await expect(interpretGeminiQuestion({...request,name:"weather_workflow_decision"},{key,transport})).resolves.toEqual(decision);
  const generation = JSON.parse(String(transport.mock.calls[0]![1]?.body)).generationConfig;
  expect(generation).not.toHaveProperty("responseJsonSchema");
  expect(generation).toHaveProperty("responseMimeType","application/json");
});

it.each([400,401,403,404,429,500])("retains a safe status but doesn't surface Google's diagnostics (%s)", async status => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({error:"private diagnostic"},{status}));
  await expect(interpretGeminiQuestion(request,{key,transport})).rejects.toMatchObject({status:status===500?503:status,
    code:"ask_browser_model",message:expect.not.stringContaining("private diagnostic")});
});

it.each([
  () => output([{text:'{"view":"forecast"}'}],"MAX_TOKENS"),
  () => output([{text:'not JSON'}]),
  () => output([{text:'[]'}]),
  () => output([{functionCall:{name:"weather_day",args:{}}}]),
  () => output([{text:"x".repeat(33_000)}]),
])("rejects invalid or oversized Gemini responses", async response => {
  await expect(interpretGeminiQuestion(request,{key,transport:async()=>response()})).rejects.toMatchObject({status:422});
});

it("rejects mismatched destinations and honors upstream cancellation before calling Google", async () => {
  const transport=vi.fn<typeof fetch>(), stop=new AbortController();
  await expect(interpretGeminiQuestion(request,{key,model:"gemini-../custom",transport})).rejects.toMatchObject({status:404});
  stop.abort(new DOMException("Stopped","AbortError"));
  await expect(interpretGeminiQuestion(request,{key,signal:stop.signal,transport})).rejects.toMatchObject({name:"AbortError"});
  expect(transport).not.toHaveBeenCalled();
});
