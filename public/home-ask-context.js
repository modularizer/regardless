import { cleanAskLanguage } from "./home-ask-language.js";
import { validateAskCard } from "./home-ask-intent.js";

const short = (s,limit) => cleanAskLanguage(typeof s==="string" ? s : "").replace(/\s+/g," ").slice(0,limit);
const structuredPath = value => typeof value==="string" && value.length<=200 &&
  /^\/[a-z0-9/._-]+$/i.test(value) && !value.startsWith("/web-search/") ? value : undefined;
const day = date => typeof date==="string" && /^\d{4}-\d\d-\d\d$/.test(date) ? date : undefined;

function lastWeatherQueries(answer,today) {
  const steps=Array.isArray(answer?.action?.workflow?.steps) ? answer.action.workflow.steps : [];
  return steps.flatMap(step=>{
    if(!["found","missing"].includes(step?.status))return [];
    const path=structuredPath(step.path);
    if(path && validateAskCard({view:"search",path},today)) return [path];
    if(step.tool==="weather-day" && day(step.date)) return ["/"+step.date+"/measurements"];
    return [];
  }).slice(-2);
}

/** Keep question/answer pairs from this thread, not loose prompts or the current UI selection.
 * The previous reply is text for reference; only validated, completed tool descriptors enter the evidence fields. */
export function recentAskTurns(records,today,clarification) {
  const turns=[];
  for(let i=0;i<records.length;i++) {
    const asked=records[i];
    if(asked?.role!=="you")continue;
    const answer=records[i+1]?.role==="ask" ? records[i+1] : null;
    const card=validateAskCard(answer?.card,today);
    const path=card?.view==="search" ? structuredPath(card.path) : undefined;
    const queries=lastWeatherQueries(answer,today);
    const priorAsk=short(asked.text,180);
    const recent={priorAsk,...(asked.dictated===true ? {dictated:true} : {})};
    if(path) {
      recent.weatherQuery=path;
      const range=answer.execution;
      if(day(range?.from) && day(range?.until))recent.usedDates=range.from+" to "+range.until;
    } else if(card && !["search","reply","workflow","clarify"].includes(card.view)) {
      recent.weatherView=[card.view,card.date,card.metric,card.source].filter(Boolean).join(" ");
    } else if(queries.length) recent.weatherQuery=queries.join(" ; ").slice(0,200);
    if((recent.weatherQuery || recent.weatherView) && card?.location)recent.place=short(card.location,75);
    if(answer?.text)recent.priorReply=short(answer.text,150);
    // Keep the evidence and user question if JSON escaping pushes a turn over the provider cap.
    while(JSON.stringify(recent).length>600 && recent.priorReply?.length)recent.priorReply=recent.priorReply.slice(0,-16);
    if(JSON.stringify(recent).length>600)recent.priorAsk=recent.priorAsk.slice(0,90);
    if(priorAsk)turns.push(JSON.stringify(recent));
  }
  if(clarification)turns.push(JSON.stringify({clarificationAsked:short(clarification.question,150)}));
  return turns.slice(-3);
}
