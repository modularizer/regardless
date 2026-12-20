import { afterEach, expect, it, vi } from "vitest";
import { claudeBridgeEnv, startClaudeAskBridge } from "./claude-ask-bridge.mjs";
import { bridgeHostPrograms, runHostProgram } from "../src/answer-tools/host-claude-bridge.ts";
import { homeAskModelInput } from "../public/home-ask-model-input.js";

const help = [
  "--safe-mode", "--setting-sources", "--settings", "--print", "--tools", "--disallowedTools",
  "--strict-mcp-config", "--mcp-config", "--disable-slash-commands", "--no-session-persistence",
  "--no-chrome", "--permission-mode", "--max-budget-usd", "--output-format", "--model",
  "--effort", "--system-prompt",
].join(" ");
const today = "2026-12-18";
const response = JSON.stringify({
  type: "result", subtype: "success", is_error: false,
  result: JSON.stringify({ view: "chart", date: today, source: "forecast", metric: "wind" }),
});
const account = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "max", email: "private" });
const open = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(open.splice(0).map(bridge => bridge.close()));
});
async function start({ login = account, result = response, flags = help } = {}) {
  const fake = vi.fn(async (_command, args) => args.includes("--help") ? flags : args.includes("auth") ? login : args.includes("--input-format")
    ? JSON.stringify({ type: "control_response", response: { request_id: "regardless-models", subtype: "success",
      response: { models: ["haiku", "sonnet", "opus"].map(value => ({ value, resolvedModel: "claude-" + value + "-5-5" })) },
    } }) : result);
  const bridge = await startClaudeAskBridge("/fixture/claude", { run: fake, hostAllowed: async () => true });
  open.push(bridge);
  vi.stubEnv("REGARDLESS_CLAUDE_ASK_BRIDGE", bridge.setting);
  const [port, secret] = bridge.setting.split(":");
  return { fake, url: "http://127.0.0.1:" + port, authorization: "Bearer " + secret };
}

it("discovers runnable Claude models without generating a prompt and executes only the selected weather request", async () => {
  const { fake } = await start();
  expect((await bridgeHostPrograms()).models.map(model => model.label)).toEqual(["Claude Haiku 5.5", "Claude Sonnet 5.5", "Claude Opus 5.5"]);
  expect(fake).toHaveBeenCalledTimes(3);
  const card = await runHostProgram("host-claude-code:claude-sonnet-5-5", homeAskModelInput("Show the gust profile", today, today, null));
  expect(card).toMatchObject({ view: "chart", date: today, metric: "wind" });
  const [bin, args, options] = fake.mock.calls[3];
  expect(bin).toBe("/fixture/claude");
  expect(args).toEqual(expect.arrayContaining(["--safe-mode", "--disable-slash-commands", "--no-session-persistence", "--strict-mcp-config", "--no-chrome", "--effort"]));
  expect(args).not.toContain("--json-schema");
  expect(args[args.indexOf("--effort") + 1]).toBe("low");
  expect(args[args.indexOf("--model") + 1]).toBe("claude-sonnet-5-5");
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args[args.indexOf("--disallowedTools") + 1]).toBe("*");
  expect(args.join(" ")).not.toContain("gust profile");
  expect(JSON.parse(JSON.parse(options.input).question)).toMatchObject({ question: "Show the gust profile" });
});

it("cannot be called by a browser, does not return login metadata, and rejects non-weather fields and models", async () => {
  const { url, authorization, fake } = await start();
  expect((await fetch(url + "/status")).status).toBe(403);
  expect((await fetch(url + "/status", { headers: { authorization, origin: "http://localhost" } })).status).toBe(403);
  expect(await (await fetch(url + "/status", { headers: { authorization } })).json()).toMatchObject({ status: "ready", models: [{ model: "claude-haiku-5-5" }, { model: "claude-sonnet-5-5" }, { model: "claude-opus-5-5" }] });
  const input = { model: "claude-haiku-5-5", question: "Weather?", today, selected: today, previous: null };
  const post = body => fetch(url + "/weather-card", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  expect((await post({ ...input, instructions: "not allowed" })).status).toBe(400);
  expect((await post({ ...input, model: "not-a-model" })).status).toBe(400);
  expect(fake).toHaveBeenCalledTimes(3);
});

it("does not run a prompt with a missing guard or an unverified or managed subscription", async () => {
  await start({ flags: help.replace("--safe-mode", "") });
  expect((await bridgeHostPrograms()).reasons.get("host-claude-code")).toContain("Update Claude Code");
  await start({ login: account.replace("max", "enterprise") });
  expect((await bridgeHostPrograms()).reasons.get("host-claude-code")).toContain("personal Claude subscription");
  const env = claudeBridgeEnv({
    HOME: "/fixture/home", ANTHROPIC_API_KEY: "private", ANTHROPIC_BASE_URL: "private",
    CLAUDE_CODE_OAUTH_TOKEN: "private", NODE_OPTIONS: "private",
  });
  expect(env.HOME).toBe("/fixture/home");
  for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "NODE_OPTIONS"])
    expect(env[key]).toBeUndefined();
});

it("rejects tool output or non-validated view output", async () => {
  await start({ result: JSON.stringify({ type: "result", subtype: "success", is_error: false, result: JSON.stringify({ view: "shell" }) }) });
  await expect(runHostProgram("host-claude-code:claude-haiku-5-5", homeAskModelInput("Show tomorrow", today, today, null))).rejects.toThrow("wasn’t a valid weather view");
});

it("returns the snow search from Claude and preserves actionable connection errors", async () => {
  const config = homeAskModelInput("when did it last snow and how much", today, today, null);
  const model = "host-claude-code:claude-sonnet-5-5";
  await start({ result: JSON.stringify({ type: "result", subtype: "success", is_error: false,
    result: '```json\n{"view":"search","path":"/snow/gt/0/in/past/last-30-days"}\n```',
  }) });
  expect(await runHostProgram(model, config)).toEqual({ view: "search", path: "/snow/gt/0/in/past/last-30-days" });
  const { fake } = await start();
  await bridgeHostPrograms();
  fake.mockRejectedValueOnce(Object.assign(new Error("private CLI details"), { bridgeCode: "claude-timeout" }));
  await expect(runHostProgram(model, config)).rejects.toThrow("Ask’s Claude bridge reached its own deadline");
});

it("classifies Claude failures without forwarding provider text or credentials", async () => {
  const { claudeWeatherFailure } = await import("./claude-weather-result.mjs");
  const status = (api_error, api_error_status) => JSON.stringify({
    type: "result", is_error: true, api_error, api_error_status, result: "untrusted provider details",
  });
  expect(claudeWeatherFailure(status("no_credential", 401))).toBe("claude-login");
  expect(claudeWeatherFailure(status("rate_limit", 429))).toBe("claude-provider-busy");
  expect(claudeWeatherFailure(status("usage_limit", 402))).toBe("claude-limit");
  expect(claudeWeatherFailure(status("model_not_found", 404))).toBe("claude-model");
  expect(claudeWeatherFailure("raw stderr that must not be exposed")).toBe("claude-failed");
});

it("runs a bounded workflow decision through the same isolated Claude bridge", async () => {
  const {homeAskWorkflowInput} = await import("../public/home-ask-workflow-plan.js");
  const { fake } = await start({result:JSON.stringify({
    type:"result", subtype:"success", is_error:false,
    result:JSON.stringify({action:"tool",tool:"web-search",args:{query:"famous birthdays July 10"}}),
  })});
  const evidence=[{id:"s1",tool:"weather-summary",result:{date:"2025-07-10",highC:39}}];
  const config=homeAskWorkflowInput({
    today,selected:today,question:"Find a famous birthday on that warm day",evidence,allowCloud:true,
  });
  expect(await runHostProgram("host-claude-code:claude-sonnet-5-5",config)).toEqual({
    action:"tool",tool:"web-search",args:{query:"famous birthdays July 10"},
  });
  const [,args,options]=fake.mock.calls[3];
  expect(args[args.indexOf("--tools")+1]).toBe("");
  expect(args[args.indexOf("--disallowedTools")+1]).toBe("*");
  expect(JSON.parse(JSON.parse(options.input).question).evidence).toEqual(evidence);
});

it("preserves only the rejected final answer and strips credentials before it leaves the bridge", async () => {
  const result = '<script>window.badReply=true</script> Not valid JSON.\nAuthorization: Bearer fake-secret\nkey sk-ant-fixture_not_a_real_secret';
  await start({result: JSON.stringify({type:"result",subtype:"success",is_error:false,result,session_id:"private-session-metadata"})});
  await expect(runHostProgram("host-claude-code:claude-haiku-5-5", homeAskModelInput("Show tomorrow",today,today,null)))
    .rejects.toMatchObject({rejectedReply:'<script>window.badReply=true</script> Not valid JSON.\n[redacted credential line]\nkey [redacted token]'});
});

it("does not expose failed CLI output or framing and caps oversized final answers", async () => {
  const { rejectedClaudeWeatherReply } = await import("./claude-weather-result.mjs");
  expect(rejectedClaudeWeatherReply('plain output that does not come from the result envelope')).toBeUndefined();
  expect(rejectedClaudeWeatherReply(JSON.stringify({type:"result",subtype:"error",is_error:true,result:"private-error"}))).toBeUndefined();
  const raw=JSON.stringify({type:"result",subtype:"success",is_error:false,result:"x".repeat(6000),session_id:"opaque-envelope-id"});
  expect(rejectedClaudeWeatherReply(raw)).toBe("x".repeat(1999)+"…");
});

it("runs the built-in Claude loop with weather MCP and emits tool events, not hidden reasoning",async()=>{
  const {readFile,writeFile}=await import("node:fs/promises");
  const {runHostConversation}=await import("../src/answer-tools/host-claude-bridge.ts");
  const {fake,url,authorization}=await start({flags:help+" --restricted --allowedTools"});
  await bridgeHostPrograms();
  fake.mockImplementationOnce(async(_bin,args,options)=>{
    expect(args[args.indexOf("--tools")+1]).toBe("WebSearch,WebFetch");
    expect(args).not.toContain("--max-turns");
    expect(args).not.toContain("--max-budget-usd");
    expect(args).toContain("--restricted");
    expect(args).not.toContain("Bash");
    const settings=JSON.parse(args[args.indexOf("--mcp-config")+1]);
    expect(Object.keys(settings.mcpServers)).toEqual(["regardless"]);
    const {traceFile,activePlace}=JSON.parse(await readFile(settings.mcpServers.regardless.env.REGARDLESS_MCP_SCOPE,"utf8"));
    expect(activePlace).toMatchObject({latitude:42,longitude:-124});
    expect(options.input).not.toContain("longitude");
    const streams=[
      {type:"assistant",message:{content:[{type:"thinking",thinking:"Private chain"},{type:"tool_use",id:"t1",name:"WebSearch",input:{query:"not forwarded"}}]}},
      {type:"assistant",message:{content:[{type:"tool_use",id:"t2",name:"mcp__regardless__weather_query",input:{path:"/tomorrow/waves"}}]}},
      {type:"result",subtype:"success",is_error:false,result:"Here is the comparison."},
    ].map(event=>JSON.stringify(event)).join("\n")+"\n";
    options.onStdout(Buffer.from(streams.slice(0,67)));
    options.onStdout(Buffer.from(streams.slice(67)));
    await writeFile(traceFile,JSON.stringify({shown:{view:"marine",date:today},trace:[{},{}]}));
    return streams;
  });
  expect((await fetch(url+"/weather-conversation",{method:"POST",headers:{authorization,origin:"http://localhost"}})).status).toBe(403);
  const steps=[];
  const result=await runHostConversation("host-claude-code:claude-sonnet-5-5",
    {question:"Research the differences among sources.",today,point:{latitude:42,longitude:-124,timezone:"America/Los_Angeles"}},
    undefined,step=>steps.push(step));
  expect(result).toMatchObject({status:"native",message:"Here is the comparison.",card:{view:"marine",date:today},toolCount:2});
  expect(steps).toEqual([{label:"Claude Code started"},{label:"Searching the public web"},
    {label:"Querying Regardless weather records",detail:"/tomorrow/waves"}]);
});

it("looks up supported PostgreSQL weather records and rejects arbitrary SQL and tools",async()=>{
  const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
  const fetcher=vi.fn(async url=>{
    expect(url.origin).toBe("http://127.0.0.1:3000");
    expect(url.pathname).toBe("/homePastWeather");
    expect(JSON.parse(url.searchParams.get("dailyAggregate"))).toMatchObject({operation:"sum",field:"rain"});
    return new Response(JSON.stringify({dailyAggregate:{value:20,days:365,comparable:365}}));
  });
  const save=vi.fn(async()=>{});
  const rpc=createWeatherMcp({port:3000,today,activePlace:{latitude:42,longitude:-124,timezone:"UTC"},fetcher,save});
  const call=(name,args)=>rpc({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}});
  expect((await call("Bash",{cmd:"cat .env"})).error).toBeDefined();
  expect(JSON.parse((await call("weather_query",{path:"https://one.invalid/"})).result.content[0].text)).toMatchObject({status:"unsupported"});
  expect(fetcher).not.toHaveBeenCalled();
  expect(JSON.parse((await call("weather_query",{path:"/stats/sum/rain/in/past/last-year"})).result.content[0].text)).toMatchObject({result:{value:20}});
  expect(JSON.parse((await call("show_weather",{path:"/2026-12-18/forecast-history"})).result.content[0].text)).toMatchObject({status:"shown",card:{view:"history"}});
  expect(save.mock.lastCall[0].shown).toMatchObject({view:"history",date:today});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("compares qualified forecast places without sending qualifiers to the geocoder or losing snow quantities",async()=>{
  const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
  const fetcher=vi.fn(async url=>{
    const place=url.searchParams.get("name");
    if (url.pathname==="/searchPlaces") {
      expect(place).toBe("Fairview");
      return Response.json([
        {name:place,region:"Oregon, United States",latitude:45,longitude:-122,timezone:"America/Los_Angeles"},
        {name:place,region:"Utah, United States",latitude:39,longitude:-111,timezone:"America/Denver"},
      ]);
    }
    const latitude=url.searchParams.get("latitude");
    expect(url.pathname).toBe("/homeForecast");
    return Response.json({source:"Forecast model",days:[{date:"2026-12-19",snowfallCm:latitude==="45"? 0 : 14,snowAccumulationMm:latitude==="45"? 0 : 100,rainMm:3}]});
  });
  const rpc=createWeatherMcp({port:3000,today:"2026-12-18",fetcher});
  const read=async place=>JSON.parse((await rpc({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"weather_query",arguments:{path:"/2026-12-19/day-overview",place}}})).result.content[0].text);
  const [a,b]=await Promise.all([read("Fairview, Oregon"),read("Fairview, UT")]);
  expect(a).toMatchObject({day:{snowfallCm:0,snowAccumulationMm:0,rainMm:3}});
  expect(b).toMatchObject({day:{snowfallCm:14,snowAccumulationMm:100,rainMm:3}});
  expect(fetcher.mock.calls.filter(([url])=>url.pathname==="/searchPlaces")).toHaveLength(1);
  expect(await read("Fairview")).toMatchObject({status:"choose-place"});
});

it("accepts typed display charts and retains a separate forecast grid anchor",async()=>{
  const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
  const profiles=[];
  const rpc=createWeatherMcp({port:3000,today:"2026-12-18",save:async item=>profiles.push(item)});
  const call=(name,args)=>rpc({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}});
  const chart={title:"A snowfall comparison",kind:"bar",labels:["2024","2025"],series:[{name:"Snowfall",values:[null,11],unit:"in"}]};
  expect(await call("show_weather_chart",chart)).toMatchObject({result:{content:[{text:expect.stringContaining('"shown"')}]}});
  expect(await call("show_weather",{path:"/tomorrow/day-overview"})).toMatchObject({result:{content:[{text:expect.stringContaining('"shown"')}]}});
  expect(profiles.at(-1)).toMatchObject({charts:[chart],shown:{view:"day",date:"2026-12-19"}});
  expect(await call("show_weather_chart",{...chart,html:"<script>alert(1)</script>"})).toMatchObject({result:{content:[{text:expect.stringContaining('"invalid-chart"')}]}});
  expect(profiles.at(-1).charts).toHaveLength(1);
});

it("passes the exact question, same-chat evidence, and repair to the host CLI",async()=>{
  const {fake}=await start();
  await bridgeHostPrograms();
  const recent=['{"priorAsk":"Which day had the most wind?","weatherQuery":"/stats/max/wind/mph/past/last-year"}'];
  const repair="Use the latest completed week only, not the previous request’s year.";
  const config=homeAskModelInput("And last week?",today,today,null,recent,repair);
  await runHostProgram("host-claude-code:claude-sonnet-5-5",config);
  const input=JSON.parse(JSON.parse(fake.mock.calls.at(-1)[2].input).question);
  expect(input).toMatchObject({question:"And last week?",recent,repair});
});

it("salvages typed archive chart series when the native CLI stops before its final response",async()=>{
  const {readFile,writeFile}=await import("node:fs/promises");
  const {fake}=await start({flags:help+" --restricted --allowedTools --verbose"});
  await bridgeHostPrograms();
  fake.mockImplementationOnce(async (_bin,args,opts)=>{
    const config=JSON.parse(args[args.indexOf("--mcp-config")+1]);
    const {traceFile}=JSON.parse(await readFile(config.mcpServers.regardless.env.REGARDLESS_MCP_SCOPE,"utf8"));
    const path="/stats/avg/high/f/by-month-of-year/past/all-history";
    opts.onStdout(Buffer.from([
      {type:"assistant",message:{content:[{type:"thinking",thinking:"not visible"}, {type:"tool_use",name:"mcp__regardless__weather_query",id:"tool-1",input:{path}}]}},
      {type:"user",message:{content:[{type:"tool_result",tool_use_id:"tool-1",content:"untrusted raw tool output"}]}},
    ].map(x=>JSON.stringify(x)).join("\n")+"\n"));
    await writeFile(traceFile,JSON.stringify({trace:[{tool:"weather_query",detail:path}],evidence:[{path,monthly:{
      label:"Average high temperature",unit:"°F",labels:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
      values:[40,null,46,null,null,null,null,null,null,null,null,null],note:"Station readings",
    }}]}));
    throw Object.assign(Error("host timed out"),{bridgeCode:"claude-timeout"});
  });
  const progress=[];
  const {runHostConversation}=await import("../src/answer-tools/host-claude-bridge.ts");
  const out=await runHostConversation("host-claude-code:claude-sonnet-5-5",{question:"plot average highs by month",today},
    undefined,entry=>progress.push(entry));
  expect(out).toMatchObject({status:"native",chartSource:"archive",charts:[{series:[{name:"Average high temperature"}]}],toolCount:1});
  expect(progress.map(x=>x.label)).toContain("Tool returned a result");
  expect(JSON.stringify(progress)).not.toMatch(/not visible|untrusted raw tool output/);
});

it("exposes every Ask workflow tool to Claude and sends live operations only to the scoped tab relay",async()=>{
  const {createWeatherMcp,weatherMcpTools}=await import("./claude-weather-tools.mjs");
  const {askWorkflowToolNames}=await import("../public/home-ask-workflow-plan.js");
  expect(weatherMcpTools.map(tool=>tool.name)).toEqual(expect.arrayContaining(askWorkflowToolNames.map(name=>name.replaceAll("-","_"))));
  const requests=[];
  const rpc=createWeatherMcp({port:3000,today,uiKey:"private-tab-key",fetcher:async(url,init)=>{
    requests.push({url:url.pathname,body:JSON.parse(init.body)});
    expect(url.origin).toBe("http://127.0.0.1:3000");
    return Response.json({status:requests.length===1 ? "found" : "applied"});
  }});
  const call=(name,args)=>rpc({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}});
  await call("inspect_ui",{target:"grid"});
  await call("annotate_ui",{target:"date",date:today,effect:"circle"});
  const bad=await call("annotate_ui",{target:"grid",effect:"circle",selector:"body"});
  expect(bad.result.content[0].text).toContain("invalid-request");
  expect(requests).toEqual([
    {url:"/nativeAskUiTool",body:{key:"private-tab-key",request:{tool:"inspect-ui",target:"grid"}}},
    {url:"/nativeAskUiTool",body:{key:"private-tab-key",request:{tool:"annotate-ui",target:"date",date:today,effect:"circle"}}},
  ]);
});

it("runs a structured monthly high/low query after more than 12 earlier tool calls",async()=>{
  const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
  const reads=[];
  const rpc=createWeatherMcp({port:3000,today,activePlace:{latitude:42,longitude:-124,timezone:"UTC"},fetcher:async url=>{
    const job=JSON.parse(url.searchParams.get("dailyAggregate"));
    reads.push(job);
    const value=job.field==="high" ? 10 : 0;
    return Response.json({dailyAggregate:{value,comparable:2,days:365,first:"2025-01-02",last:"2025-02-03",
      monthRows:[{month:1,value,comparable:1},{month:2,value,comparable:1}]}});
  }});
  let id=0;
  const call=async(name,args)=>JSON.parse((await rpc({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name,arguments:args}})).result.content[0].text);
  for(let i=0;i<17;i++)expect(await call("weather_summary",{path:"/stats/avg/high/f/by-month"+i})).toMatchObject({status:"invalid-request"});
  const result=await call("aggregate_weather",{groupBy:"month-of-year",series:[
    {operation:"avg",metric:"high",unit:"f"},{operation:"avg",metric:"low",unit:"f"},
  ]});
  expect(result).toMatchObject({status:"found",place:"Current app location",series:[
    {monthly:{label:"Average high temperature",values:[50,50,null,null,null,null,null,null,null,null,null,null]}},
    {monthly:{label:"Average low temperature",values:[32,32,null,null,null,null,null,null,null,null,null,null]}},
  ]});
  expect(reads).toHaveLength(2);
  expect(reads[0]).toMatchObject({from:"1940-01-01",until:"2026-12-17",monthOfYear:true,operation:"avg"});
});

it("executes one SQL tool request and displays the SQL rows without a second model tool call",async()=>{
 const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
 const reads=[], receipts=[];
 const rpc=createWeatherMcp({port:3000,today,activePlace:{latitude:42,longitude:-124,timezone:"UTC"},
   save:async receipt=>receipts.push(receipt),fetcher:async(url,init)=>{
    expect(url.pathname).toBe("/askArchiveSql");
    reads.push(JSON.parse(init.body));
    return Response.json({status:"found",columns:["band","avg_value","peak"],rows:[["A",10,18],["B",null,22]]});
 }});
 const sql="SELECT CASE WHEN high_c > 10 THEN 'A' ELSE 'B' END AS band, avg(high_c) AS avg_value, max(high_c) AS peak FROM weather_daily GROUP BY 1 ORDER BY 1";
 const out=await rpc({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"query_archive",arguments:{sql,
   plot:{kind:"bar",labels:"band",series:[{column:"avg_value",unit:"°C"},{column:"peak",unit:"°C"}]}}}});
 expect(reads).toHaveLength(1);
 expect(reads[0]).toMatchObject({sql});
 expect(JSON.parse(out.result.content[0].text)).toMatchObject({display:"shown",rowCount:2});
 expect(receipts[0].charts[0]).toMatchObject({kind:"bar",labels:["A","B"],series:[{values:[10,null]},{values:[18,22]}]});
});

it("lets a structured Claude turn run until the requester cancels it and then frees the bridge",async()=>{
  const {fake}=await start();
  await bridgeHostPrograms();
  const config=homeAskModelInput("Edit the live display",today,today,null);
  const model="host-claude-code:claude-sonnet-5-5";
  const requester=new AbortController();
  let started, stopped;
  const running=new Promise(resolve=>{started=resolve;});
  const cancelled=new Promise(resolve=>{stopped=resolve;});
  fake.mockImplementationOnce(async(_bin,_args,options)=>new Promise((_resolve,reject)=>{
    expect(options.timeout).toBe(0);
    options.signal.addEventListener("abort",()=>{stopped();reject(options.signal.reason);},{once:true});
    started();
  }));
  const pending=runHostProgram(model,config,undefined,undefined,requester.signal);
  const rejected=expect(pending).rejects.toMatchObject({name:"AbortError"});
  await running;
  requester.abort();
  await Promise.all([rejected,cancelled]);
  expect(await runHostProgram(model,config)).toMatchObject({view:"chart"});
});

it("serves checkout only on the authenticated local development bridge and writes the host file",async()=>{
  const {execFileSync}=await import("node:child_process");
  const {mkdtemp,mkdir,readFile,rm,writeFile}=await import("node:fs/promises");
  const {join}=await import("node:path"),{tmpdir}=await import("node:os");
  const root=await mkdtemp(join(tmpdir(),"dev-bridge-checkout-"));
  try {
    await mkdir(join(root,"public"));
    const path="public/example.js";
    await writeFile(join(root,path),"export const value = 1;\n");
    execFileSync("git",["init","-q",root]);
    execFileSync("git",["-C",root,"add",path]);
    expect(await startClaudeAskBridge(null)).toBeNull();
    const instance=await startClaudeAskBridge(null,{editCheckout:true,checkoutRoot:root});
    open.push(instance);
    const [port,secret]=instance.setting.split(":");
    const post=(action,input,auth=secret)=>fetch("http://127.0.0.1:"+port+"/checkout",{
      method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+auth},body:JSON.stringify({action,input}),
    });
    expect((await post("read",{path},"wrong")).status).toBe(403);
    const file=await (await post("read",{path})).json();
    expect(file).toMatchObject({status:"found",text:"export const value = 1;\n"});
    const edit={path,revision:file.revision,before:"value = 1",after:"value = 42"};
    expect(await (await post("edit",edit)).json()).toMatchObject({status:"applied",path,line:1});
    expect(await (await post("edit",edit)).json()).toHaveProperty("status","stale-revision");
    expect(await readFile(join(root,path),"utf8")).toBe("export const value = 42;\n");
  } finally { await rm(root,{force:true,recursive:true}); }
});

it("discovers the past-years grid and queues it with exact years and a week start without querying the archive",async()=>{
 const {createWeatherMcp}=await import("./claude-weather-tools.mjs");
 const fetcher=vi.fn();
 const saved=[];
 const handle=createWeatherMcp({port:3000,today,fetcher,save:async record=>{saved.push(record);}});
 const call=async(name,args={})=>JSON.parse((await handle({jsonrpc:"2.0",id:1,method:"tools/call",
   params:{name,arguments:args}})).result.content[0].text);
 const catalog=await call("list_app_views");
 expect(catalog.views).toContainEqual(expect.objectContaining({view:"past-years",path:expect.stringContaining("from-<start-date>")}));
 const result=await call("show_weather",{path:"/2026-12-18/past-years/years-1972-1999-2012-2022/from-2026-12-14"});
 expect(result).toMatchObject({status:"shown",card:{view:"years",date:"2026-12-18",from:"2026-12-14",years:"2022,2012,1999,1972"}});
 expect(saved.at(-1).shown).toEqual(result.card);
 expect(fetcher).not.toHaveBeenCalled();
 expect(await call("show_weather",{path:"/2026-12-18/past-years/years-2026-2027"})).toMatchObject({status:"invalid-view"});
});
