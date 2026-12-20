import {describe,expect,it,vi} from "vitest";
import {weatherCountFollowup} from "./home-ask-followup.js";
import {runAskPlan} from "./home-ask-retry.js";

const today="2026-12-18";
const winter="/stats/snow/days-by-winter/in/past/last-50-winters";
const thisYear="/stats/count/snow/gt/0/in/past/from/2026-08-01/to/2026-12-17";
const history=[{role:"you",text:"plot the number of snow days per winter for the past 50 years"},
  {role:"ask",card:{view:"search",path:winter,location:"Bend, Oregon"},replayPlace:{prefix:"/in/bend/oregon"}}];
const question="how many so far this year";
describe("grounded weather count follow-ups",()=>{
  it("keeps the metric and saved place and distinguishes snow year from winter",()=>{
    expect(weatherCountFollowup(question,today,history)).toMatchObject({card:{path:thisYear,location:"Bend, Oregon"},
      replayPlace:{prefix:"/in/bend/oregon"},checking:false});
    expect(weatherCountFollowup("And how many this winter?",today,history)?.card.path)
      .toBe(thisYear.replace("2026-08-01","2026-12-01"));
    expect(weatherCountFollowup(question,"2026-08-01",history)).toEqual({empty:true});
    expect(weatherCountFollowup(question,today,[{role:"ask",card:{view:"search",path:winter.replace("days-by","totals-by")}}])).toBeNull();
    expect(weatherCountFollowup(question+" and how much snow",today,history)).toBeNull();
    expect(weatherCountFollowup(question+" in Paris",today,history)).toBeNull();
  });
  it("rechecks saved count queries and can recover a prior prose-only bad answer",()=>{
    const last={role:"you",text:question};
    const bad={role:"ask",text:"There are 0 snow days today.",chatReply:true};
    const corrected=weatherCountFollowup("that is false",today,[...history,last,bad]);
    expect(corrected).toMatchObject({checking:true,card:{path:thisYear}});
    expect(weatherCountFollowup("that's wrong",today,[...history,last,{role:"ask",card:corrected.card}]))
      .toMatchObject({checking:true,card:{path:thisYear}});
    expect(weatherCountFollowup("that is false",today,[last,bad])).toBeNull();
  });
  it("rejects the fabricated zero and wrong place before accepting a grounded plan",async()=>{
    const countFollowup=weatherCountFollowup(question,today,history);
    const modelPlan=vi.fn()
      .mockResolvedValueOnce({status:"ready",card:{view:"reply",message:"Snow days this year on 2026-12-18: 0."}})
      .mockResolvedValueOnce({status:"ready",card:{view:"search",path:"/stats/count/snow/gt/0/in/past/this-year"}});
    const out=await runAskPlan({today,question},{countFollowup,modelPlan,signal:new AbortController().signal});
    expect(out.attempts.map(x=>x.state)).toEqual(["rejected","accepted"]);
    expect(out.result.card).toEqual(countFollowup.card);
    expect(modelPlan.mock.calls.every(([request])=>request.question===question && request.repair.includes(thisYear))).toBe(true);
  });
  it("falls back to the verified query when the model keeps changing scope",async()=>{
    const countFollowup=weatherCountFollowup(question,today,history);
    const modelPlan=vi.fn().mockResolvedValue({status:"ready",card:{view:"search",path:thisYear,location:"Paris"}});
    const out=await runAskPlan({today,question},{countFollowup,modelPlan,signal:new AbortController().signal});
    expect(out.attempts.map(x=>x.state)).toEqual(["rejected","rejected","verified"]);
    expect(out).toMatchObject({verifiedFallback:true,result:{card:{path:thisYear,location:"Bend, Oregon"}}});
  });
});
