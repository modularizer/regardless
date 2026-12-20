import { expect,it,vi } from "vitest";
import type { Database } from "../storage/database.js";
import { handleMcpRequest } from "./mcp-bridge.js";

vi.mock("./browser-view.js",()=>({browserViewTool:{name:"show_weather_in_tab"}}));
vi.mock("./agent-mvp.js",()=>({
  agentMvpTools:[],
  AgentMvpToolError:Error,
  isHomeMutation:()=>false,
  isCodeTool:()=>false,
  isAgentMutation:()=>false,
  runAgentMvpTool:()=>{throw Error("Unexpected regular tool call.");},
}));
const db={} as Database;
const rpc=(method:string,params:unknown={})=>({jsonrpc:"2.0",id:1,method,params});

it("hides checkout without the authenticated callback and executes it once for the opted-in connection",async()=>{
  const name="development_checkout", args={action:"edit",input:{path:"public/example.js",before:"x",after:"y"}};
  expect(await handleMcpRequest(db,rpc("tools/list"))).toMatchObject({body:{result:{tools:[]}}});
  expect(await handleMcpRequest(db,rpc("tools/call",{name,arguments:args}))).toMatchObject({body:{error:{code:-32602}}});
  const checkout=vi.fn(async()=>({status:"applied"}));
  const options={checkout};
  expect(await handleMcpRequest(db,rpc("tools/list"),undefined,options)).toMatchObject({body:{result:{tools:[{name,annotations:{readOnlyHint:false}}]}}});
  expect(await handleMcpRequest(db,rpc("tools/call",{name,arguments:args}),"2025-11-25",options))
    .toMatchObject({body:{result:{structuredContent:{status:"applied"}}}});
  expect(checkout).toHaveBeenCalledExactlyOnceWith(args);
});
