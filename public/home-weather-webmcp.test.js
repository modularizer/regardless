import { describe, expect, it, vi } from "vitest";
import { mountWeatherWebMcp, weatherWebMcpTools } from "./home-weather-webmcp.js";
function setup(model) {
  const handlers = {
    today:()=> "2026-12-21",
    readDay:vi.fn(async card=>model ?? {day:{date:card.date,high:5,low:-3,latitude:42,longitude:-111},label:"Station measurements",source:"NOAA"}),
    openWeather:vi.fn(async card=>({card, privateChat:"never returned"})),
    openScreen:vi.fn(async()=> "Knots is open."),
  };
  const [read,open,screen]=weatherWebMcpTools(handlers);
  const result = async (tool,args,options) => JSON.parse((await tool.execute(args,options)).content[0].text);
  return {handlers,read,open,screen,result};
}
describe("Regardless WebMCP",()=>{
  it("gives supported top-level browsers just the documented tools and skips an iframe",async()=>{
    const {handlers}=setup();
    const context={registerTool:vi.fn(),waitForToolsUntil:vi.fn()}, view={};
    view.top=view;
    await mountWeatherWebMcp(handlers,{modelContext:context,defaultView:view});
    expect(context.registerTool.mock.calls.map(([tool])=>tool.name)).toEqual(["read_weather_day","open_weather_view","open_regardless_screen"]);
    expect(context.waitForToolsUntil).toHaveBeenCalledOnce();
    context.registerTool.mockClear();
    expect(await mountWeatherWebMcp(handlers,{modelContext:context,defaultView:{top:view}})).toEqual([]);
    expect(context.registerTool).not.toHaveBeenCalled();
    expect(await mountWeatherWebMcp(handlers,{defaultView:view})).toEqual([]);
  });
  it("returns only explicit weather values rather than coordinates or private page state",async()=>{
    const {read,result,handlers}=setup();
    expect(read.annotations.readOnlyHint).toBe(true);
    await expect(result(read,{date:"yesterday",source:"observed"})).resolves.toEqual({
      status:"ready",date:"2026-12-20",highC:5,lowC:-3,label:"Station measurements",source:"NOAA",
    });
    expect(handlers.openWeather).not.toHaveBeenCalled();
    const missing=setup({missing:"No observations"});
    await expect(missing.result(missing.read,{})).resolves.toEqual({status:"unavailable",date:"2026-12-21"});
  });
  it("passes the place’s relative date through the normal app route and exposes no records",async()=>{
    const {open,result,handlers}=setup();
    await expect(result(open,{view:"surf",date:"tomorrow",place:"La Jolla Shores, California"})).resolves.toEqual({
      status:"opened",view:"marine",date:"2026-12-22",
    });
    expect(handlers.openWeather.mock.calls[0][0]).toMatchObject({location:"La Jolla Shores, California",locationDate:"tomorrow"});
  });
  it("rejects private-address inputs, callbacks, invalid dates, and unexposed actions",async()=>{
    const {read,open,screen,result,handlers}=setup();
    await expect(result(open,{view:"day",place:"123 Example St"})).rejects.toThrow("public place");
    await expect(result(open,{view:"day",url:"https://example.com"})).rejects.toThrow("Invalid");
    await expect(result(read,{date:"2026-02-30"})).rejects.toThrow("invalid");
    await expect(result(screen,{screen:"calendar"})).rejects.toThrow("Choose");
    expect(handlers.openWeather).not.toHaveBeenCalled();
    expect(handlers.openScreen).not.toHaveBeenCalled();
  });
  it("does not execute a cancelled tool",async()=>{
    const {screen,result,handlers}=setup();
    const stop = new AbortController(); stop.abort();
    await expect(result(screen,{screen:"knots"},{signal:stop.signal})).rejects.toMatchObject({name:"AbortError"});
    expect(handlers.openScreen).not.toHaveBeenCalled();
  });
});
