import { expect, it, vi } from "vitest";
import { archiveDecision, wantsStationArchivePlan } from "./home-ask-archive-plan.js";
import { createAskGroqConnection } from "./home-ask-groq.js";
import { namedAskLocation } from "./home-ask-intent.js";
import { executeAskWorkflow } from "./home-ask-workflow.js";

const today="2026-12-21";
const feb=(year,last)=>({operation:"avg",metric:"low",unit:"f",start:year+"-02-01",end:year+"-02-"+last,operator:"none",threshold:0});

it("does not geocode units or distributive words, but preserves named cities",()=>{
  expect(namedAskLocation("Show the rainfall in inches, and mention any gaps")).toBeNull();
  expect(namedAskLocation("Show station coverage for each")).toBeNull();
  expect(namedAskLocation("What was the rainfall in Seattle, WA?")?.location).toBe("Seattle, WA");
});
it("compiles typed archive requests and rejects invalid dates, units and comparisons",()=>{
  expect(wantsStationArchivePlan("Compare measured average lows in February 2024 and 2025")).toBe(true);
  expect(wantsStationArchivePlan("Give the recorded precipitation totals for both periods")).toBe(true);
  expect(wantsStationArchivePlan("Look up the hottest recorded day in 2020 online")).toBe(false);
  expect(wantsStationArchivePlan("Use historical estimates for maximum snow in 2020")).toBe(false);
  const plan=(intervals,preference="none")=>archiveDecision({intervals,preference},today);
  expect(plan([feb(2024,29),feb(2025,28)],"lower")?.calls[0].args.path).toBe("/stats/avg/low/f/past/from/2024-02-01/to/2024-02-29");
  expect(plan([feb(2025,29)])).toBeNull();
  expect(plan([feb(2027,28)])).toBeNull();
  expect(plan([{...feb(2025,28),unit:"mph"}])).toBeNull();
  expect(plan([feb(2025,28),{...feb(2024,29),operation:"max"}],"higher")).toBeNull();
  expect(plan([feb(2025,28),feb(2025,28)])).toBeNull();
});
it.each([true,false])("uses Groq's chosen station intervals and correct Fahrenheit difference (full coverage: %s)", async full=>{
  const transport=vi.fn(async(_url,req)=>{
    const wire=JSON.parse(req.body);
    expect(wire.response_format.json_schema.name).toBe("station_archive_selection");
    return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify({
      intervals:[feb(2024,29),feb(2025,28)],preference:"lower",
    })}}]});
  });
  const groq=createAskGroqConnection(transport,"fixture-key");
  const read=vi.fn(async(endpoint,params)=>{
    expect(endpoint).toBe("homePastWeather");
    const q=JSON.parse(params.dailyAggregate);
    expect(q).toMatchObject({operation:"avg",field:"low",estimate:false});
    const leap=q.from==="2024-02-01",days=leap ? 29 : 28;
    return {dailyAggregate:{value:leap ? 0 : -5,days,comparable:full ? days : days-1}};
  });
  const result=await executeAskWorkflow({question:"Which February had lower measured average daily lows, 2024 or 2025?",
    today,selected:today,model:"session-groq",read,decide:groq.workflow,signal:new AbortController().signal});
  expect(transport).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.stationArchive).toBe(true);
  expect(result.steps.every(x=>x.status==="found")).toBe(true);
  expect(result.message).toContain("23°F");
  expect(result.message).toContain("32°F");
  expect(result.message).toContain(full ? "lower by **9°F**" : "Incomplete station coverage");
  if (!full) expect(result.message).toContain("on the days measured");
});
