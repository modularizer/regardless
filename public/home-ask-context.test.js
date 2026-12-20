import {expect,it} from "vitest";
import {recentAskTurns} from "./home-ask-context.js";
const today="2026-12-18";
it("carries the executed query and time scope, not a rejected model plan or home point",()=>{
 const old=[{role:"you",text:"How much rain last week?"},{role:"ask",text:"1.2 inches",
   action:{path:"/this-is-the-rejected-search"},card:{view:"search",path:"/stats/sum/rain/in/past/from/2026-12-07/to/2026-12-13",location:"Paris, France"},
   execution:{from:"2026-12-07",until:"2026-12-13"},replayPlace:{place:{latitude:48.123,longitude:2.567}}}];
 expect(recentAskTurns(old,today).map(JSON.parse)).toEqual([{
  priorAsk:"How much rain last week?",weatherQuery:"/stats/sum/rain/in/past/from/2026-12-07/to/2026-12-13",
  place:"Paris, France",usedDates:"2026-12-07 to 2026-12-13",priorReply:"1.2 inches"}]);
 expect(recentAskTurns([],today)).toEqual([]);
});
it("keeps prior prose separate from weather tools and prevents failed actions from becoming evidence",()=>{
 const recent=recentAskTurns([{role:"you",text:"And this week?"},{role:"ask",text:"0 inches",
   action:{path:"/stats/sum/rain/in/past/last-7-days",attempts:[{state:"rejected"}]}}],today);
 expect(recent.map(JSON.parse)).toEqual([{priorAsk:"And this week?",priorReply:"0 inches"}]);
});
