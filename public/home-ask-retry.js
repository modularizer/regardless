import {countFollowupHint, countFollowupIssue} from "./home-ask-followup.js";
import {askCapabilityIssue, askPlotScopeIssue, askSnowYearIssue, exactSnowYearQuery, exactWinterRecovery, requestsPlot, validateAskCard} from "./home-ask-intent.js";

const badShape={message:"The model did not return a usable query.",repair:"Return one supported weather view or an exact typed search path. Preserve every measure, date range, grouping, location, and unit."};
// Only known application errors are safe to show in a saved plan. Provider
// bodies can contain account details, credentials, or unrelated diagnostics.
const groqModel = (model) => ["browser-groq", "session-groq", "host-groq"].includes(model);

export function askFailureReason(error, model) {
  const message=typeof error?.message==="string" ? error.message : "";
  if(error?.askStatusCode===422 || error?.rejectedReply)return "The model replied, but the app couldn’t read a valid weather plan.";
  if(error?.askStatusCode===409)return "Another browser model request is still running.";
  if(groqModel(model)){
    if([401,403].includes(error?.askStatusCode))return "Groq rejected this connection. Reconnect in the model menu.";
    if(error?.askStatusCode===404)return "That Groq model is unavailable. Choose another model or use an exact weather search.";
    if(error?.askStatusCode===429)return "Groq is rate-limited. Try again later or use an exact weather search.";
    if(error?.askStatusCode===400)return "Groq rejected the request format. You can still use an exact weather search.";
    if(error?.askStatusCode===504 || error?.name==="TimeoutError")return "Regardless stopped waiting for Groq. No response arrived before the request deadline.";
    if(error?.askStatusCode>=500 || error instanceof TypeError)return "Couldn’t reach Groq. Try again or use an exact weather search.";
  }
  if(/^Another Regardless request is still using the local Claude Code bridge\./.test(message))
    return "Another Regardless request is still using the local Claude Code bridge.";
  if(/^The Claude service is temporarily throttled or busy\./.test(message))
    return "The Claude service is temporarily throttled or busy; this is not an account usage reading.";
  if(/^Claude Code hit an account or usage limit\./.test(message))
    return "Claude Code reported an account usage or billing limit.";
  if(error?.askStatusCode===429 || /^(?:Claude Code is busy|Claude Code has hit|The selected Ollama model is busy)/.test(message))
    return "The selected model is busy or rate-limited.";
  if(/^(?:Claude Code didn’t finish in time|Ask’s Claude bridge reached its own deadline)/.test(message))
    return "Ask’s Claude bridge hit an app deadline, not a Claude usage limit.";
  if(error?.name==="TimeoutError" || /^The selected Ollama model took too long/.test(message))
    return "The selected model did not finish before the timeout.";
  if(/^The host Claude Code connection isn’t ready\./.test(message))return "The host Claude Code connection isn’t ready. Check its login or restart Regardless.";
  if(error?.askStatusCode===503)return "The app could not start or complete the selected model request (HTTP 503).";
  if(error?.askStatusCode===403)return "The app was not authorized to use that model connection.";
  if(error?.askStatusCode===400)return "The model bridge rejected the app’s request (HTTP 400).";
  return "The app could not complete the selected model request.";
}

/** Keep the original question intact, retry only model planning, and never run a rejected query. */
export async function runAskPlan(request,{modelPlan,signal,onAttempt,countFollowup,maxAttempts,budgetMs=request.model?.startsWith("host-claude-code:") ? null : groqModel(request.model) ? 40_000 : 135_000}) {
  const budget=budgetMs===null ? signal : AbortSignal.any([signal,AbortSignal.timeout(budgetMs)]);
  const attempts=[];
  let issue=undefined, lastError, providerFailure;
  const annual=countFollowup ? null : exactSnowYearQuery(request.question,request.today);
  const attemptsAllowed=maxAttempts ?? (countFollowup || annual || groqModel(request.model) ? 2 : 4);
  const scopedIssue=candidate=>countFollowup ? countFollowupIssue(countFollowup,candidate,request.today) :
    askSnowYearIssue(annual,candidate,request.today);
  const add=(attempt,willRetry=false)=>{attempts.push(attempt);onAttempt?.(attempt,[...attempts],willRetry);};
  for(let i=0;i<attemptsAllowed && !budget.aborted;i++){
    signal.throwIfAborted();
    let result;
    try {
      result=await modelPlan({...request,...(issue || countFollowup || annual ? {repair:issue?.repair ?? (countFollowup ? countFollowupHint(countFollowup) : askSnowYearIssue(annual,null,request.today).repair)} : {})},budget);
    } catch(error) {
      signal.throwIfAborted();
      lastError=error;
      if(error?.name==="AbortError" && !budget.aborted)throw error;
      issue=scopedIssue(null) ?? askPlotScopeIssue(request.question,null,request.today) ?? badShape;
      const rejected=error?.askStatusCode===422 || Boolean(error?.rejectedReply);
      const reason=askFailureReason(error,request.model);
      providerFailure=rejected ? undefined : reason;
      const terminal=!rejected && (/^The host Claude Code connection isn’t ready\./.test(error?.message ?? "") ||
        [400,401,403,404,409,429].includes(error?.askStatusCode));
      add({number:i+1,state:rejected ? "rejected" : "unavailable",reason},
        !terminal && i+1<attemptsAllowed && !budget.aborted);
      if(terminal)break;
      continue;
    }
    signal.throwIfAborted();
    providerFailure=undefined;
    if(result?.status==="unconfigured" && !countFollowup && !annual)return {result,attempts};
    if(result?.status==="unconfigured") {
      add({number:i+1,state:"unavailable",reason:"The selected model is unavailable."});
      break;
    }
    const candidate=validateAskCard(result?.card,request.today);
    // Compare the proposed plan against the original wording, not the correction given to the model.
    const capability=candidate && !["clarify","workflow"].includes(candidate.view) && askCapabilityIssue(request.question,candidate);
    issue=scopedIssue(candidate) ?? askPlotScopeIssue(request.question,candidate,request.today) ??
      (capability && !capability.record ? {message:capability.message,repair:capability.message+
        " Preserve the original criteria and choose a supported exact search or workflow."} : undefined) ??
      (!candidate && !result?.capabilityGap ? badShape : undefined);
    if(!issue && result?.status==="ready") {
      add({number:i+1,state:"accepted",card:candidate});
      return {result:countFollowup ? {...result,card:countFollowup.card} : result,attempts};
    }
    issue??=badShape;
    add({number:i+1,state:"rejected",card:candidate,reason:issue.message},i+1<attemptsAllowed && !budget.aborted);
  }
  signal.throwIfAborted();
  const exact=attempts.length ? countFollowup?.card ?? annual?.card ?? exactWinterRecovery(request.question,request.today) : null;
  if(exact){
    add({state:"verified",card:exact,reason:"Regardless matched every term to a supported query after trying the selected model."});
    return {result:{status:"ready",card:exact},attempts,verifiedFallback:true};
  }
  if(providerFailure)return {result:{status:"invalid"},attempts,issue,lastError,providerFailure};
  if(requestsPlot(request.question) && attempts.length && !askPlotScopeIssue(request.question,null,request.today))
    return {result:{status:"ready",card:{view:"workflow"}},attempts,issue,lastError};
  return {result:{status:"invalid"},attempts,issue,lastError};
}
