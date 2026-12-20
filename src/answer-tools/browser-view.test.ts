import { describe,expect,it,vi } from "vitest";
import { authorizeBrowserView,boardPersonalOwner,closeBoard,createBoard,publishBoard,publishBrowserView,readBoard,subscribeBoard } from "./agent-board.js";
import { parseBrowserView } from "./browser-view.js";
import { handleMcpRequest } from "./mcp-bridge.js";
import type { Database } from "../storage/database.js";
vi.mock("./appearance.js",()=>({parseTheme:()=>({})}));
vi.mock("./board-display.js",()=>({BoardError:class extends Error {},parseBoardDisplay:(value:unknown)=>value}));
vi.mock("./agent-conversation.js",()=>({agentConversationGuidance:""}));
vi.mock("./agent-mvp.js",()=>({
  agentMvpTools:[{name:"weather",inputSchema:{type:"object"}}],
  AgentMvpToolError:class extends Error {},isHomeMutation:()=>false,isCodeTool:()=>false,isAgentMutation:()=>false,
  runAgentMvpTool:vi.fn(),
}));

describe("One-tab agent pairing",()=>{
  it("publishes a typed command to only the paired viewer and rejects use after disconnect",()=>{
    const a=createBoard(undefined,"weather-view"), b=createBoard(undefined,"weather-view");
    const send=vi.fn(), unaffected=vi.fn();
    subscribeBoard(a.id,a.viewerToken,send);
    subscribeBoard(b.id,b.viewerToken,unaffected);
    expect(()=>publishBrowserView(a.id,a.viewerToken,{view:"forecast"})).toThrow();
    expect(()=>publishBrowserView(a.id,b.agentToken,{view:"forecast"})).toThrow();
    expect(()=>boardPersonalOwner(a.id,a.agentToken)).toThrow();
    expect(()=>publishBoard(a.id,a.agentToken,{title:"Not allowed"})).toThrow();
    expect(()=>readBoard(a.id,a.agentToken)).toThrow();
    expect(publishBrowserView(a.id,a.agentToken,{view:"sky",date:"2026-12-19",event:"sunset"})).toEqual({sent:true,version:1});
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({browserView:{view:"sky",date:"2026-12-19",event:"sunset"}}));
    expect(unaffected).toHaveBeenCalledTimes(1);
    closeBoard(a.id,a.viewerToken);
    expect(()=>authorizeBrowserView(a.id,a.agentToken)).toThrow();
    closeBoard(b.id,b.viewerToken);
  });
  it("rejects arbitrary navigation, coordinates, scripts, saved preferences and invalid dates",()=>{
    for(const input of [{view:"forecast",href:"https://example.com"},{view:"forecast",location:"40.7,-70.1"},
      {view:"forecast",location:"32 Main Street"},{view:"forecast",location:"my home"}, {view:"day",date:"2026-02-30"},
      {view:"calendar",date:"2026-12-19"},{view:"forecast",script:"alert(1)"}]) expect(()=>parseBrowserView(input)).toThrow();
    expect(parseBrowserView({view:"day",date:"2026-12-19",location:"San Diego, California"})).toMatchObject({location:"San Diego, California"});
  });
  it("advertises only the UI tool on paired MCP, and never returns the viewer state",async()=>{
    const db={} as Database, options={allowTool:()=>false,browserView:vi.fn(()=>({sent:true,version:1}))};
    const rpc=(method:string,params:Record<string,unknown>={})=>({jsonrpc:"2.0",id:1,method,params});
    const listing=await handleMcpRequest(db,rpc("tools/list"),undefined,options);
    expect(listing.body).toMatchObject({result:{tools:[{name:"show_weather_in_tab"}]}});
    const unpaired=await handleMcpRequest(db,rpc("tools/list"));
    expect(JSON.stringify(unpaired)).not.toContain("show_weather_in_tab");
    const sent=await handleMcpRequest(db,rpc("tools/call",{name:"show_weather_in_tab",arguments:{view:"forecast"}}),"2025-11-25",options);
    expect(sent.body).toMatchObject({result:{structuredContent:{sent:true,version:1}}});
    expect(options.browserView).toHaveBeenCalledExactlyOnceWith({view:"forecast"});
  });
});
