import { parseWeatherStatistics, snowYearStart } from "./weather-statistics.js";

const thisPeriod = /^(?:and |so )?how many(?: of those)?(?: (?:have we had )?so far)? (?:this year|this winter)(?: so far)?$/i;
const disputed = /^(?:no[,.]? )?(?:that(?:'s| is) (?:false|wrong|incorrect|not right)|(?:please )?(?:recheck|check again|try again))$/i;
const normalize = text => String(text ?? "").trim().replace(/[?!.]+$/, "").replaceAll("’","'").replace(/\s+/g," ");
const stats = (card,today) => card?.view === "search" ? parseWeatherStatistics(card.path,today) : null;
const isCount = query => query?.aggregate && query.operation === "count" && !query.error;
const countBase = query => query.path.toLowerCase().match(/^\/stats\/count\/.+?\/past(?:\/estimates)?(?=\/|$)/)?.[0];

/** Derive scope from executed query descriptors, never the text of an AI answer or the visible grid. */
export function weatherCountFollowup(question,today,history) {
  const requested=normalize(question);
  const checking=disputed.test(requested);
  const last=history.at(-1);
  let period=checking ? normalize(history.at(-2)?.text) : requested;
  let anchor=last;
  const prior=stats(anchor?.card,today);
  if (checking && isCount(prior)) return {card:anchor.card,query:prior,replayPlace:anchor.replayPlace,checking};
  if (checking) {
    // Older conversations can contain a prose-only answer to the time follow-up.
    if (last?.role!=="ask" || !last.chatReply || !thisPeriod.test(period)) return null;
    anchor=history.at(-3);
  }
  if (!thisPeriod.test(period) || anchor?.role!=="ask") return null;
  const previous=stats(anchor.card,today);
  const base=isCount(previous) ? countBase(previous) : previous?.winterSeries && previous.winterMetric!=="totals"
    ? "/stats/count/snow/gt/0/in/past"+(previous.estimate ? "/estimates" : "") : null;
  if(!base)return null;
  const year=Number(today.slice(0,4)), mmdd=today.slice(5);
  const yesterday=new Date(Date.parse(today+"T00:00:00Z")-86_400_000).toISOString().slice(0,10);
  const winter=/\bthis winter\b/i.test(period);
  // Dec–Feb season to date, or the most recent winter when asked after February.
  const startYear=mmdd>="12-01" ? year : year-1;
  const endOfWinter=new Date(Date.UTC(startYear+1,2,0)).toISOString().slice(0,10);
  const snowfall=base.split("/").includes("snow");
  const from=winter ? startYear+"-12-01" : snowfall ? snowYearStart(today)+"-08-01" : year+"-01-01";
  const until=winter && endOfWinter<yesterday ? endOfWinter : yesterday;
  if(until<from)return {empty:true};
  const card={view:"search",path:base+"/from/"+from+"/to/"+until,
    ...(anchor.card.location ? {location:anchor.card.location} : {})};
  const query=stats(card,today);
  return isCount(query) ? {card,query,replayPlace:anchor.replayPlace,checking} : null;
}

export function countFollowupIssue(expected,candidate,today) {
  const got=stats(candidate,today);
  const want=expected.query;
  if (isCount(got) && got.from===want.from && got.until===want.until &&
      got.estimate===want.estimate && JSON.stringify(got.groups)===JSON.stringify(want.groups) &&
      (!candidate.location || candidate.location===expected.card.location)) return null;
  return {message:"The model didn’t return the same daily count for the requested date range.",
    repair:countFollowupHint(expected)};
}

export function countFollowupHint(expected) {
  return "This is a follow-up to an executed weather query. "+(expected.checking ? "Recheck the prior count against the records. " : "")+
    "Return a search card with this exact path: "+expected.card.path+". Keep the prior location. Do not answer with a number or use a single-day view.";
}
