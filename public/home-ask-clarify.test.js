import {expect,it,vi} from "vitest";
import {normalizeAskClarification,shouldAskClarification} from "./home-ask-clarify.js";
import {validateAskCard} from "./home-ask-intent.js";
import {validateWorkflowDecision} from "./home-ask-workflow-plan.js";
import {executeAskWorkflow} from "./home-ask-workflow.js";

const today="2026-12-18", choice={reason:"time",question:"Which weekend did you mean?",choices:["This weekend","Next weekend"]};
const estimates={reason:"estimate",question:"Use historical estimates instead?",choices:["Yes","No"]};
it("keeps one short question and rejects duplicate, malformed, or excessive choices",()=>{
  expect(normalizeAskClarification(choice)).toEqual(choice);
  expect(normalizeAskClarification({...choice,choices:[]})).toBeTruthy();
  for(const choices of [["only one"],["This","this"],["Click https://example.com","No"],["a","b","c","d","e"]])
    expect(normalizeAskClarification({...choice,choices})).toBeNull();
  expect(normalizeAskClarification({...choice,question:"One? Two?"})).toBeNull();
  expect(validateAskCard({view:"day",date:today,clarification:choice},today)).toMatchObject({view:"day",clarification:choice});
  expect(shouldAskClarification({...choice,reason:"incompatible-scope"},"What was the biggest heat wave?")).toBeNull();
  expect(shouldAskClarification(choice,"Which forecast?",{answered:true})).toBeNull();
});
it("only allows asking about estimates after a missing observed result and respects measurements-only",()=>{
  expect(normalizeAskClarification(estimates)).toBeNull();
  expect(shouldAskClarification(estimates,"Snow history (measurements only)",{estimateMissing:true})).toBeNull();
  const finish={action:"finish",message:"No measurements matched.",citations:[],clarification:estimates};
  expect(validateWorkflowDecision(finish,today,[])).not.toHaveProperty("clarification");
  expect(validateWorkflowDecision(finish,today,[{id:"s1",result:{status:"missing",kind:"observed"}}])).toMatchObject({clarification:estimates});
});
it("returns a grounded workflow answer before an optional follow-up and does not ask again after an answer",async()=>{
  const cfg={question:"Which forecast for the Dec 15 event?",today,selected:today,model:"fixture",signal:new AbortController().signal,
    publicSearch:vi.fn(),read:vi.fn(async()=>({days:[{date:"2026-12-15",kind:"station",high:10}]})),
    decide:async({evidence})=>({status:"ready",decision:evidence.length
      ? {action:"finish",message:"Dec 15 reached 50°F at the station.",citations:["s1"],clarification:choice}
      : {action:"tool",tool:"weather-day",args:{date:"2026-12-15",source:"observed"}}}),
  };
  expect(await executeAskWorkflow(cfg)).toMatchObject({message:"Dec 15 reached 50°F at the station.",clarification:choice});
  expect(await executeAskWorkflow({...cfg,clarified:true})).not.toHaveProperty("clarification");
});

it("does not interrupt a weather question for a location already selected",()=>{
  const question="Which city did you mean?";
  const ask={reason:"place",question,choices:[]};
  expect(shouldAskClarification(ask,"How much snow tomorrow?",{placeKnown:true})).toBeNull();
  expect(shouldAskClarification(ask,"How much snow tomorrow?")).toEqual(ask);
});
