import { cleanAskLanguage } from "./home-ask-language.js";

const reasons=["place","time","incompatible-scope","estimate"];
export const askClarificationSchema={
  type:["object","null"],additionalProperties:false,required:["reason","question","choices"],
  properties:{
    reason:{type:"string",enum:reasons},
    question:{type:"string"},
    choices:{type:"array",items:{type:"string"}},
  },
};
function clean(value,max) {
  if(typeof value!=="string" || value.length>max || /[<>@\r\n]|https?:|www\.|[\u0000-\u001f\u007f]/iu.test(value)) return "";
  return cleanAskLanguage(value).trim();
}
export function normalizeAskClarification(raw,{allowEstimate=false}={}) {
  if(!raw || typeof raw!=="object" || Array.isArray(raw) ||
    Object.keys(raw).some(key=>!["reason","question","choices"].includes(key)) || !reasons.includes(raw.reason) ||
    raw.reason==="estimate" && !allowEstimate || !Array.isArray(raw.choices) || raw.choices.length===1 || raw.choices.length>4) return null;
  const question=clean(raw.question,200);
  if(!question.endsWith("?") || question.slice(0,-1).includes("?")) return null;
  const choices=raw.choices.map(choice=>clean(choice,64));
  if(choices.some(choice=>!choice || /^[!/#]/.test(choice)) || new Set(choices.map(choice=>choice.toLowerCase())).size!==choices.length) return null;
  if(raw.reason==="estimate" && (choices.length!==2 || !choices.every(choice=>/^(?:yes|no)$/i.test(choice)))) return null;
  return {reason:raw.reason,question,choices};
}

/** One interruption per request, never for an ordinary subjective ranking. */
export function shouldAskClarification(raw,question,{answered=false,estimateMissing=false,placeKnown=false}={}) {
  const ask=normalizeAskClarification(raw,{allowEstimate:estimateMissing});
  if (!ask || answered || (ask.reason==="place" && placeKnown)) return null;
  if (ask.reason==="estimate" && /\b(?:only (?:station|observed|measured)|(?:station|observed|measured|measurements) only|no estimates|not estimates|without estimates)\b/i.test(question))
    return null;
  if (ask.reason==="incompatible-scope" && /\b(?:biggest|worst|best|hottest|snowiest|wettest|rainiest|coldest|strongest|most intense|stormiest)\b/i.test(question))
    return null;
  return ask;
}
