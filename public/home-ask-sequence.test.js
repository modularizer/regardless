import { describe, expect, it, vi } from "vitest";
import { anchorAskToReference, askCapabilityIssue, validateAskCard } from "./home-ask-intent.js";
import { describeAskAction, executeAskCard } from "./home-ask-views.js";

const today="2026-12-18";
const path="/snow/gt/6/in/past";
const recipe=(next)=>validateAskCard({view:"search",path:path+"/then/"+next,location:"Fixture City"},today);
describe("result-dependent Ask workflow",()=>{
  it("validates only a dated past search and one supported dependent view",()=>{
    const plan=recipe("forecast-history");
    expect(plan?.path).toBe(path+"/then/forecast-history");
    expect(recipe("execute")).toBeNull();
    expect(recipe("measurements/then/hourly-readings")).toBeNull();
    expect(validateAskCard({view:"search",path:"/rain/gt/1/in/latest/then/measurements"},today)).toBeNull();
    expect(validateAskCard({view:"search",path:"/stats/max/high/f/past/this-year/then/measurements"},today)).toBeNull();
    expect(askCapabilityIssue("Find the storm, then show forecast history",{view:"search",path})?.message).toContain("second step");
    expect(anchorAskToReference(plan,"2026-04-22").path).toBe(path+"/to/2026-04-21/then/forecast-history");
    expect(describeAskAction(plan,today,undefined,true)).toMatchObject({action:"2 steps", summary:expect.stringMatching(/ → Forecast history$/)});
  });
  it("passes the first actual date and resolved place into the existing readings card",async()=>{
    const first={card:{view:"search",path,location:"Fixture City, State"},answer:{date:"2025-01-20",message:"Matched 8 inches."}};
    const open=vi.fn().mockResolvedValueOnce(first).mockImplementation(async card=>({card,model:{missing:""}}));
    const signal=new AbortController().signal;
    const step=vi.fn();
    const result=await executeAskCard(recipe("measurements"),{ open,signal,onStep:step });
    expect(open.mock.calls).toEqual([[{view:"search",path,location:"Fixture City"},signal],
      [{view:"day",date:"2025-01-20",metric:"all",source:"observed",location:"Fixture City, State"},signal]]);
    expect(step).toHaveBeenCalledWith("Station measurements","2025-01-20");
    expect(result.answer.message).toContain("Matched 8 inches.");
    expect(result.answer.message).toContain("Opened station measurements");
  });
  it("opens forecast history and past years on the matching day without claiming readings were found",async()=>{
    const signal=new AbortController().signal;
    for (const [terminal,view] of [["forecast-history","history"],["past-years","years"]]) {
      const open=vi.fn().mockResolvedValueOnce({card:{view:"search", path},answer:{date:"2025-01-20",message:"Matched 8 inches."}})
        .mockImplementation(async card=>({card}));
      const result=await executeAskCard(recipe(terminal),{open,signal});
      expect(open).toHaveBeenLastCalledWith({view,date:"2025-01-20"},signal);
      expect(result.answer.message).toContain("Opened");
    }
  });
  it("retains the verified match if opening the dependent view fails",async()=>{
    const signal=new AbortController().signal;
    const first={card:{view:"search",path},answer:{date:"2025-01-20",message:"Matched 8 inches."}};
    const open=vi.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error("Offline"));
    const result=await executeAskCard(recipe("forecast-history"),{open,signal});
    expect(result.card).toEqual(first.card);
    expect(result.answer.message).toBe("Matched 8 inches. I couldn’t open forecast history for that day.");
  });
  it("doesn't invent dates when nothing matches and honors cancellation between steps",async()=>{
    const open=vi.fn().mockResolvedValue({card:{view:"search",path},answer:{message:"No match."}});
    const signal=new AbortController().signal;
    expect((await executeAskCard(recipe("forecast-history"),{open,signal})).answer.message).toContain("without a matching date");
    expect(open).toHaveBeenCalledTimes(1);
    open.mockReset();
    const controller=new AbortController();
    open.mockImplementation(async()=>{ controller.abort(); return {answer:{date:"2025-01-20"}}; });
    await expect(executeAskCard(recipe("forecast-history"),{open,signal:controller.signal})).rejects.toHaveProperty("name","AbortError");
    expect(open).toHaveBeenCalledTimes(1);
  });
});
