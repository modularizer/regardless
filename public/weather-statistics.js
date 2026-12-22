const dayMs = 86_400_000;
const shift = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + dayMs * n).toISOString().slice(0, 10);
const shiftYear=(date,offset)=>{
  const year=Number(date.slice(0,4))+offset;
  const day=year+date.slice(4);
  return valid(day) ? day : year+"-02-28"; // February 29 in a non-leap comparison year.
};
const lightningPathTail = String.raw`/stats/observed-lightning/forecast-(?:lightning|thunder)/(?:1-day-out|(?:[2-9]|10)-days-out)/past(?:/last-\d{1,3}-days|/from/\d{4}-\d\d-\d\d/to/\d{4}-\d\d-\d\d)?(?:/model-(?:gfs|ecmwf|icon|gem|jma|ukmo|blend|weather-gov|site-[a-z0-9][a-z0-9_-]{0,79}))?/?$`;
const metric = "(?:high|low|rain|snow|precip|wind|gust)";
const unit = "(?:c|f|in|cm|mm|mph|kmh|mps)";
const comparison = String.raw`${metric}/(?:gt|gte|lt|lte|eq|ne)/-?\d{1,5}(?:\.\d{1,4})?/${unit}`;
const aggregatePathTail = String.raw`/stats/(?:(?:sum|max|min|avg)/${metric}/${unit}|count(?:/condition/is/clear|/${comparison}(?:/(?:and|or)/${comparison}){0,23})?)(?:/by-month-of-year)?/past(?:/estimates)?(?:/all-history|/last-winter|/last-year|/this-year|/last-calendar-year|/this-calendar-year|/calendar-year-\d{4}|/year-\d{4}|/last-\d{1,4}-days|/from/\d{4}-\d\d-\d\d/to/\d{4}-\d\d-\d\d)?/?$`;
const annualPathTail = String.raw`/stats/sum/(?:snow|rain|precip)/(?:in|mm|cm)/(?:by-year|by-calendar-year)/past(?:/estimates)?/(?:last-(?:[2-9]|10)-years|from/\d{4}-(?:01-01|08-01)/to/\d{4}-(?:12-31|07-31))/?$`;
const annualShape = new RegExp("^" + annualPathTail, "i");
const winterSeriesTail = String.raw`/stats/snow/(?:(?:days-|totals-)?by-(?:winter|year))/(?:in|cm|mm)/past(?:/estimates)?(?:/last-\d{1,2}-(?:winters|years)|/from/\d{4}-(?:12-01|08-01)/to/\d{4}-(?:02-(?:28|29)|07-31))/?$`;
const winterSeriesShape = new RegExp("^" + winterSeriesTail, "i");
const spellPathTail = String.raw`/stats/(?:max|min)/avg/(?:high|low|midpoint)/(?:f|c)/over-(?:[2-9]|[12]\d|30)-days/past(?:/estimates|/prefer-observed)?/(?:last-(?:[1-9]|[12]\d|30)-years|year-\d{4}|from/\d{4}-\d\d-\d\d/to/\d{4}-\d\d-\d\d)/?$`;
const spellShape = new RegExp("^" + spellPathTail, "i");
export const weatherStatisticsPathTail = "(?:" + lightningPathTail + "|" + aggregatePathTail + "|" + annualPathTail + "|" + winterSeriesTail + "|" + spellPathTail + ")";
const pathShape = new RegExp("^" + lightningPathTail, "i");
const aggregateShape = new RegExp("^" + aggregatePathTail, "i");
const valid = date => Number.isFinite(Date.parse(date)) && new Date(Date.parse(date)).toISOString().slice(0,10) === date;
export const snowYearStart = date => Number(date.slice(0,4)) - (date.slice(5)<"08-01" ? 1 : 0);
export const snowYearLabel = year => year+"–"+String(year+1).slice(-2);
const dateLabel = date => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));

const unitsByMetric = {
  high:["c","f"], low:["c","f"], rain:["in","mm","cm"], snow:["in","mm","cm"], precip:["in","mm","cm"],
  wind:["mph","kmh","mps"], gust:["mph","kmh","mps"],
};
const metricLabels = { high:"High temperature", low:"Low temperature", rain:"Rainfall", snow:"Snowfall",
  precip:"Total precipitation", wind:"Daily peak sustained wind", gust:"Daily peak gust" };
const operations = { sum:"Total", max:"Highest", min:"Lowest", avg:"Average", count:"Days matching" };
const unitLabels = { f:"°F", c:"°C", in:" in", cm:" cm", mm:" mm", mph:" mph", kmh:" km/h", mps:" m/s" };
function parseWeatherAggregate(path, today) {
  if (!aggregateShape.test(path) || !valid(today)) return null;
  const [, operation, ...tail] = path.toLowerCase().split("/").filter(Boolean);
  const past = tail.indexOf("past");
  const args = tail.slice(0,past);
  const monthOfYear=args.at(-1)==="by-month-of-year";
  if(monthOfYear)args.pop();
  const window = tail.slice(past+1);
  const estimate = window[0] === "estimates";
  if (estimate) window.shift();
  const token = window[0] ?? (monthOfYear ? "all-history" : "last-365-days"), year = Number(today.slice(0,4));
  const clearOnly = operation === "count" && args.join("/") === "condition/is/clear";
  if (clearOnly && !estimate) return { error:"Historical clear-day counts require labeled estimates." };
  const yesterday = shift(today,-1);
  let from, until = yesterday;
  const season = /^(?:last-year|this-year|year-\d{4})$/.test(token) && args.some((value,i)=>value==="snow" && (operation!=="count" || i%5===0));
  if(token==="all-history") {
    if(!monthOfYear)return {error:"All-history requires a month-of-year grouping."};
    from="1940-01-01";
  } else if (season) {
    const start=snowYearStart(today);
    const y=token==="last-year" ? start-1 : token==="this-year" ? start : Number(token.slice(5));
    from=y+"-08-01";
    until=y===start ? yesterday : (y+1)+"-07-31";
  } else if (/^(?:last-(?:calendar-)?year|this-(?:calendar-)?year|(?:calendar-)?year-\d{4})$/.test(token)) {
    const y=token.startsWith("last-") ? year-1 : token.startsWith("this-") ? year : Number(token.slice(-4));
    from=y+"-01-01";
    if(y!==year)until=y+"-12-31";
  } else if (token === "last-winter") {
    // Most recent fully completed December–February meteorological winter.
    const endsIn = today.slice(5) >= "03-01" ? year : year - 1;
    from = (endsIn - 1) + "-12-01";
    until = shift(endsIn + "-03-01", -1);
  } else if (token === "from") {
    from = window[1]; until = window[3];
  } else {
    const days = Number(token.split("-")[1]);
    if (days < 1) return { error:"Choose at least one completed day." };
    from = shift(yesterday,1-days);
  }
  if (!valid(from) || !valid(until) || from < "1940-01-01" || from > until || until > yesterday)
    return { error:"Choose a completed date window from 1940 onward." };
  let field, output, groups = [], description;
  if (clearOnly) {
    groups = [[{field:"clear",op:"eq",amount:1,unit:"boolean"}]];
    description = "Days classified clear in ERA5’s daily weather estimates";
  } else if (operation === "count") {
    if (!args.length) return { error:"Choose at least one condition to count days." };
    groups = [[]];
    const labels = [];
    const opMark = {gt:">",gte:"≥",lt:"<",lte:"≤",eq:"=",ne:"≠"};
    for (let i=0; i<args.length; i+=5) {
      const [type, op, amount, unit, conjunction] = args.slice(i,i+5);
      if (!unitsByMetric[type]?.includes(unit) || (!["high","low"].includes(type) && Number(amount)<0))
        return { error:"Choose compatible units for every reading." };
      groups.at(-1).push({ field:type, op, amount:Number(amount), unit });
      labels.push(metricLabels[type] + " " + opMark[op] + " " + amount + unitLabels[unit]);
      if (conjunction === "or") groups.push([]);
      if (conjunction) labels.push(conjunction.toUpperCase());
    }
    description = labels.join(" ");
  } else {
    [field, output] = args;
    if (!unitsByMetric[field]?.includes(output) || operation === "sum" && !["rain","snow","precip"].includes(field))
      return { error:"Choose a supported metric and unit for this statistic." };
    description = operations[operation] + " " + metricLabels[field].toLowerCase();
  }
  const title = clearOnly ? "Estimated clear days" : operation === "count" ? "Matching days" : description;
  const count = Math.round((Date.parse(until)-Date.parse(from))/dayMs)+1;
  return { statistics:true, aggregate:true, path, operation, field, output, groups, estimate, from, until, count, title:monthOfYear ? title+" by month of year" : title,
    ...(monthOfYear ? {monthOfYear:true} : {}),
    description:description+(monthOfYear ? " · January–December across the selected years" : "") + (clearOnly ? "" : " · " + (estimate ? "Historical estimates" : "Station measurements")) +
      " · " + dateLabel(from) + " to " + dateLabel(until) };
}
function completedWinter(start) {
  return "from/" + start + "-12-01/to/" + shift((start+1) + "-03-01", -1);
}
/** Recognizes only trailing, explicitly stated windows. Absolute bounds use the conversation date. */
export function weatherAggregatePeriod(text, today) {
  if (!valid(today)) return null;
  const q=text.trim().replace(/[?!.]+$/, "");
  const period=/\s+(?:(?:in|during|of|for|over)\s+)?(?:the\s+)?(last winter|last week|(?:past year|past 12 months|last 12 months)|last (?:calendar )?year|this (?:calendar )?year|the year|calendar year (?:19|20)\d{2}|(?:19|20)\d{2}|winter(?:\s+of)?\s+['’]?(?:\d{2}|(?:19|20)\d{2})\s*[-–—/]\s*['’]?(?:\d{2}|(?:19|20)\d{2}))(?: was)?$/i.exec(q);
  if (!period) return null;
  const token=period[1].toLowerCase(), current=Number(today.slice(0,4));
  const phrase=q.slice(0,period.index);
  if (["past year","past 12 months","last 12 months"].includes(token)) return {phrase,window:"last-365-days"};
  if (token === "last week") {
    const weekday=new Date(today+"T00:00Z").getUTCDay();
    const monday=shift(today,-((weekday+6)%7));
    return {phrase,window:"from/"+shift(monday,-7)+"/to/"+shift(monday,-1)};
  }
  if (token === "last winter") return {phrase,window:completedWinter(current-(today.slice(5)>="03-01"?1:2))};
  if (token.startsWith("winter")) {
    const [first,second]=token.match(/\d+/g);
    // A two-digit start uses the current century unless that would place it in the future.
    const century=Math.floor(current/100)*100;
    let start=first.length===2 ? century+Number(first) : Number(first);
    if(first.length===2 && start>current) start-=100;
    const next=start+1;
    return {phrase,window:(start>=1940 && (second.length===2 ? next%100===Number(second) : next===Number(second))) ?
      completedWinter(start) : null};
  }
  const window=token.startsWith("calendar year ") ? "calendar-year-"+token.slice(-4) :
    ["last calendar year","this calendar year"].includes(token) ? token.replaceAll(" ","-") :
    token==="last year" ? "last-year" : token.endsWith("year") ? "this-year" : "year-"+token;
  return {phrase,window};
}
function localWinterSeries(text, today, estimate) {
  if (!valid(today)) return null;
  const request = text.replace(/^(?:and |now |then )+/, "");
  const series = /^(?:plot|graph|chart|show (?:me )?|compare) (?:the )?(?:snow(?:fall)? days and (?:total )?(?:snow|snowfall)|days (?:with snow and|and) (?:total )?snow(?:fall)?|(?:total )?snow(?:fall)? and (?:snow(?:fall)? )?days) (?:per winter|(?:by|each) winter) (?:for |over |in )?(?:the )?(?:past|last) (\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|a decade|decade)(?: (?:years?|winters?))?$/.exec(request);
  if (!series) return null;
  const count = Number(series[1]) || ({two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9})[series[1]] || 10;
  if (!Number.isInteger(count) || count < 2 || count > 80) return null;
  const ending = Number(today.slice(0,4)) - (today.slice(5) < "03-01" ? 1 : 0);
  return { view:"search", path:"/stats/snow/by-winter/in/past" + (estimate ? "/estimates" : "") +
    "/from/" + (ending-count) + "-12-01/to/" + shift(ending + "-03-01",-1) };
}

function localDailyAggregate(question, today) {
  let q = question.toLowerCase().trim().replace(/[?!.]+$/, "").replace(/\braingfall\b/g,"rainfall");
  const estimate = /\b(?:using|from) (?:historical |era5 )?estimates$/.test(q);
  if (estimate) q = q.replace(/\s+(?:using|from) (?:historical |era5 )?estimates$/,"");
  const countToDate = /^how many (?:snow(?:fall)? days|days (?:with|of) snow(?:fall)?) (?:so far this year|this year so far)$/.test(q);
  if(countToDate && valid(today)) {
    const from=snowYearStart(today)+"-08-01", until=shift(today,-1);
    if(from>until)return null;
    return {view:"search",path:"/stats/count/snow/gt/0/in/past"+(estimate ? "/estimates" : "")+"/from/"+from+"/to/"+until};
  }
  const series = localWinterSeries(q,today,estimate);
  if (series) return series;
  const spell = /^(?:what|when|which) (?:was |were )?(?:the )?(?:(?:biggest|worst|hottest|strongest|most intense|most severe) (?:heat[ -]?wave|hot spell)|(?:worst|coldest|strongest|most intense|most severe) cold (?:snap|spell)|(?:hottest|coldest) (?:[2-9]|[12]\d|30)[ -]days?(?: in a row| stretch)?)(?: was)?(?: (?:of|in|over|during) (?:the )?(?:(?:past |last )?(\d{1,2}|ten|twenty|decade) ?(?:years?)?|((?:19|20)\d{2})))?$/.exec(q);
  if (spell) {
    const cold=/\bcold/.test(q), days=Number(/\b([2-9]|[12]\d|30)[ -]days?\b/.exec(q)?.[1])||3;
    const n=({ten:10,twenty:20,decade:10})[spell[1]] ?? Number(spell[1] ?? 10);
    if (!spell[2] && (!Number.isInteger(n) || n<1 || n>30)) return null;
    const end=spell[2] ? "year-"+spell[2] : "last-"+n+"-years";
    return {view:"search",path:"/stats/"+(cold?"min/avg/low":"max/avg/high")+"/f/over-"+days+"-days/past"+(estimate?"/estimates":"/prefer-observed")+"/"+end};
  }
  const period=weatherAggregatePeriod(q,today);
  if (period && !period.window) return null;
  const window=period?.window ?? "last-365-days";
  if (period) q=period.phrase;
  const ranking = /^(?:what|which) (?:was (?:the )?)?(?:(snowiest|wettest|rainiest) (?:calendar )?year|(?:calendar )?year (?:had|got|saw) (?:the )?most (snowfall|snow|rainfall|rain|precipitation))(?: was)? (?:of|in|over|during) (?:the )?(?:past|last) (decade|ten|[2-9]|10)(?: years)?$/.exec(q);
  if(ranking) {
    const field = /snow/.test(ranking[1] ?? ranking[2]) ? "snow" : /wettest|precipitation/.test(ranking[1] ?? ranking[2]) ? "precip" : "rain";
    const years = Number(ranking[3]) || 10;
    return {view:"search",path:"/stats/sum/"+field+"/in/by-"+(q.includes("calendar year") ? "calendar-" : "")+"year/past"+(estimate ? "/estimates" : "")+"/last-"+years+"-years"};
  }
  const end = "/past" + (estimate ? "/estimates" : "") + "/" + window;
  const dayExtreme=/^(?:(?:what|which|when) (?:was |is )?)?(?:the )?(?:(hottest|warmest|coldest) day(?: was)?|day (?:was|had) (?:the )?(hottest|warmest|coldest|highest high|lowest low))$/.exec(q);
  if (dayExtreme) return {view:"search",path:"/stats/"+(/coldest|lowest/.test(dayExtreme[1] ?? dayExtreme[2]) ? "min/low" : "max/high")+"/f"+end};
  const snowiest = /^(?:what|which) day (?:(?:got|had|recorded|saw) (?:the )?most (?:snowfall|snow)|was (?:the )?snowiest)$/;
  if (snowiest.test(q)) return { view:"search",path:"/stats/max/snow/in" + end };
  const prefix = /^(?:what (?:was|is) (?:the )?|what (?:the )?|show (?:me )?(?:the )?|what.s (?:the )?|how much )/;
  q = q.replace(prefix,"");
  const rain = /^(?:cumulative|total) (?:amount of )?(rainfall|rain|snowfall|snow|precipitation)$/.exec(q) ??
    (/^how much (?:snowfall|snow)\b/i.test(question) ? /^(snowfall|snow)(?: did (?:we|it) (?:get|have|record)| fell)?$/.exec(q) : null);
  if (rain) return { view:"search", path:"/stats/sum/" + (rain[1].startsWith("rain") ? "rain" : rain[1].startsWith("snow") ? "snow" : "precip") + "/in" + end };
  const extrema = /^(highest|lowest|average) (hi|high|low|high temperature|low temperature|daily high|daily low)(?: temperature)?$/.exec(q);
  if (extrema) return { view:"search", path:"/stats/" + ({highest:"max",lowest:"min",average:"avg"}[extrema[1]]) +
    "/" + (extrema[2].includes("low") ? "low" : "high") + "/f" + end };
  if (/^how many (?:sunny|clear) days(?: were there| did (?:we|it) (?:have|get|see|record))?$/.test(q))
    return {view:"search",path:"/stats/count/condition/is/clear/past/estimates/" + window};
  if (/^how many (?:days (?:of|had|with) snow(?:fall)?|(?:snow|snowy|snowfall) days)(?: did (?:we|it) (?:have|get|see|record)| were there)?$/.test(q))
    return {view:"search",path:"/stats/count/snow/gt/0/in" + end};
  const count = /^how many days (?:had|with|saw) (.+)$/.exec(q);
  if (!count) return null;
  const parts = count[1].split(/\s+(and|or)\s+/);
  const criteria = parts.map((piece,i) => {
    if (i%2) return piece;
    const test = /^(wind(?: speed)?|gusts?|rain(?:fall)?|snow(?:fall)?|precip(?:itation)?|high|low) (over|more than|at least|under|less than|at most|[<>]=?|=)\s*(-?\d+(?:\.\d+)?|-?\.\d+)\s*(mph|km\/h|kmh|m\/s|mps|inches|inch|in|mm|cm|degrees|°[fc]|[fc]|["″])$/.exec(piece);
    if (!test) return null;
    const [,label,op,amount,u] = test;
    const type = label.startsWith("wind") ? "wind" : label.startsWith("gust") ? "gust" :
      label.startsWith("rain") ? "rain" : label.startsWith("snow") ? "snow" : label.startsWith("precip") ? "precip" : label;
    const unit = ({inches:"in",inch:"in",'"':"in","″":"in","km/h":"kmh","m/s":"mps",degrees:"f"}[u] ?? u).replace("°","");
    const cmp = {"over":"gt","more than":"gt",">":"gt","at least":"gte",">=":"gte","under":"lt","less than":"lt","<":"lt","at most":"lte","<=":"lte","=":"eq"}[op];
    return type + "/" + cmp + "/" + Number(amount) + "/" + unit;
  });
  return criteria.every(Boolean) ? { view:"search", path:"/stats/count/" + criteria.join("/") + end } : null;
}

export function parseWeatherStatistics(path, today) {
  if (typeof path !== "string" || path.length > 2048) return null;
  if (winterSeriesShape.test(path) && valid(today)) {
    const [, , , mode, output, , ...window] = path.toLowerCase().replace(/\/$/,"").split("/");
    const estimate=window[0]==="estimates";
    if (estimate) window.shift();
    const snowYear=mode.endsWith("-year");
    const last=(snowYear ? /^last-(\d+)-years$/ : /^last-(\d+)-winters$/).exec(window[0]);
    const completed=snowYear ? snowYearStart(today) : Number(today.slice(0,4))-(today.slice(5)<"03-01" ? 1 : 0);
    const startSuffix=snowYear ? "-08-01" : "-12-01";
    const endAt=year=>snowYear ? year+"-07-31" : shift(year+"-03-01",-1);
    const from=last ? (completed-Number(last[1]))+startSuffix : window[1];
    const until=last ? endAt(completed) : window[3];
    if(!valid(from) || !from.endsWith(startSuffix) || !valid(until)) return {error:"Choose complete snow years or winters using the matching date boundaries."};
    const beginning=Number(from.slice(0,4)), ending=Number(until.slice(0,4)), winters=ending-beginning;
    if (from<"1940-01-01" || until>=today || winters<2 || winters>80 ||
        until!==endAt(ending)) return {error:"Choose 2–80 completed "+(snowYear ? "August–July snow years" : "December–February winters")+" from 1940 onward."};
    const winterMetric=mode.startsWith("days-") ? "days" : mode.startsWith("totals-") ? "totals" : "both";
    const title=winterMetric==="days" ? "Snowfall days by winter" : winterMetric==="totals" ? "Total snowfall by winter" : "Snowfall by winter";
    return {statistics:true,aggregate:true,winterSeries:true,...(snowYear ? {snowYear:true} : {}),winterMetric,path,operation:"sum",field:"snow",output,groups:[],estimate,
      from,until,winters,title:snowYear ? title.replace("winter","snow year") : title,description:(snowYear ? title.replace("winter","snow year")+" · August 1–July 31 · " : title+" · December–February · ")+(estimate ? "Historical estimates" : "Station measurements")};
  }
  if (spellShape.test(path) && valid(today)) {
    const [, , operation, , field, output, span, , ...tail]=path.toLowerCase().split("/");
    const estimate=tail[0]==="estimates", preferObserved=tail[0]==="prefer-observed";
    if(estimate || preferObserved) tail.shift();
    const yesterday=shift(today,-1), rollingDays=Number(span.split("-")[1]), year=Number(today.slice(0,4));
    const token=tail[0];
    const from=token==="from" ? tail[1] : token.startsWith("year-") ? token.slice(5)+"-01-01" :
      shiftYear(today,-Number(token.split("-")[1]));
    const through=token==="from" ? tail[3] : token.startsWith("year-") && Number(token.slice(5))!==year ? token.slice(5)+"-12-31" : yesterday;
    const count=Math.round((Date.parse(through)-Date.parse(from))/dayMs)+1;
    if(!valid(from) || !valid(through) || from<"1940-01-01" || through>yesterday || count<rollingDays || count>11_000)
      return {error:"Choose a completed date range from 1940 onward, up to 30 years."};
    const title=operation==="max" ? "Hottest stretch" : "Coldest stretch";
    const measure=field==="midpoint" ? "average of daily high–low midpoints" : "average daily "+field;
    return {statistics:true,aggregate:true,path,operation,field,output,groups:[],estimate,preferObserved,rollingDays,from,until:through,count,title,measure,
      description:rollingDays+" consecutive days · "+measure+" · "+dateLabel(from)+" to "+dateLabel(through)};
  }
  if (annualShape.test(path) && valid(today)) {
    const [, , , field, output, grouping, , ...window] = path.toLowerCase().split("/");
    const estimate = window[0] === "estimates";
    if(estimate) window.shift();
    const snowYear=field==="snow" && grouping==="by-year" && (window[0]!=="from" || window[1].endsWith("-08-01"));
    const year = snowYear ? snowYearStart(today) : Number(today.slice(0,4));
    const digits = Number(window[0].split("-")[1]);
    const start=snowYear ? "-08-01" : "-01-01", end=snowYear ? "-07-31" : "-12-31";
    const from = window[0] === "from" ? window[1] : (year-digits)+start;
    const until = window[0] === "from" ? window[3] : (snowYear ? year : year-1)+end;
    const years = Number(until?.slice(0,4))-Number(from?.slice(0,4))+(snowYear ? 0 : 1);
    if(!valid(from) || !from.endsWith(start) || !valid(until) || !until.endsWith(end) ||
       from<"1940-01-01" || until>=today || years<2 || years>10)
      return {error:"Compare two to ten completed "+(snowYear ? "August–July snow years" : "calendar years")+" from 1940 onward."};
    const count=Math.round((Date.parse(until)-Date.parse(from))/dayMs)+1;
    const title=({snow:"Snowiest year",rain:"Rainiest year",precip:"Wettest year"})[field];
    return {statistics:true,aggregate:true,rankYears:true,...(snowYear ? {snowYear:true} : {}),path,operation:"sum",field,output,groups:[],estimate,
      from,until,count,years,title,description:title+" · "+(snowYear ? "August 1–July 31 · " : "")+from.slice(0,4)+"–"+until.slice(0,4)};
  }
  const aggregate = parseWeatherAggregate(path,today);
  if (aggregate) return aggregate;
  if (!pathShape.test(path)) return null;
  if (!valid(today)) return { error:"Choose a valid date for the statistics." };
  const parts = path.toLowerCase().split("/").filter(Boolean);
  const [, , forecast, token, , window, start, , end] = parts;
  const model = parts.find(part => part.startsWith("model-"))?.slice(6);
  const lead = Number.parseInt(token, 10), yesterday = shift(today, -1);
  const last = window?.startsWith("last-") ? Number.parseInt(window.slice(5), 10) : 365;
  const from = window === "from" ? start : shift(yesterday, 1-last), until = window === "from" ? end : yesterday;
  if (last < 1 || last > 366 || !valid(from) || !valid(until) || from < "2003-01-01" || from > until || until > yesterday)
    return { error:"Choose a completed date window from 2003 onward." };
  const count = Math.round((Date.parse(until)-Date.parse(from))/dayMs)+1;
  if (count > 366) return { error:"Choose up to 366 days for this statistic." };
  return { statistics:true, path, forecast, model, lead, from, until, count, title:"Lightning forecast coverage",
    description: (forecast === "forecast-thunder" ? "Thunderstorm forecasts (proxy)" : "Lightning forecasts") + " " + lead +
      (lead === 1 ? " day" : " days") + " ahead on dates with nearby lightning reports · " + dateLabel(from) + " to " + dateLabel(until) };
}
export function localWeatherStatistics(question, today) {
  const aggregate = localDailyAggregate(question,today);
  if (aggregate) return aggregate;
  if (!/\b(?:observed|reported|recorded)\s+light(?:n)?ing\b/i.test(question) || !/\b(?:what\s+(?:percent(?:age)?|fraction)|how\s+often)\b/i.test(question) ||
    !/\bforecast(?:ed)?\b/i.test(question) || /\b(?:since|between|before|from|after|yesterday|today|last)\b/i.test(question)) return null;
  const word = /\b(10|[1-9]|one|two|three|four|five|six|seven|eight|nine|ten)\s+days?\s+(?:ahead|in advance)\b/i.exec(question)?.[1]?.toLowerCase();
  if (!word) return null;
  const lead = Number(word) || "zero one two three four five six seven eight nine ten".split(" ").indexOf(word);
  const forecast = /\bthunderstorms?\b/i.test(question) ? "thunder" : "lightning";
  const path = "/stats/observed-lightning/forecast-" + forecast + "/" + lead + (lead === 1 ? "-day-out" : "-days-out") + "/past";
  return { view:"search", path };
}
export function statisticsBlocks(dates) {
  const blocks = [];
  for (const date of [...new Set(dates)].sort().reverse()) {
    const block = blocks.at(-1);
    if (block && date >= shift(block.end, -7)) block.dates.push(date);
    else blocks.push({ end:date, dates:[date] });
  }
  return blocks;
}
const ratio = (hits, compared) => ({ hits, compared, percent: compared ? Math.round(hits / compared * 1000) / 10 : null });
export function scoreWeatherStatistics(dates, forecastDays) {
  const known = [...new Set(dates)];
  const tally = (get) => {
    let hits = 0, compared = 0;
    for (const date of known) {
      const flag = get(forecastDays.get(date));
      if (typeof flag === "boolean") { compared++; if (flag) hits++; }
    }
    return ratio(hits, compared);
  };
  return { reported:known.length, exact:tally(day => day?.lightningForecast),
    thunder:tally(day => day?.recap?.thunderstormPresent) };
}
export async function runWeatherStatistics({ query, read, signal, forecastSource, elevation = {}, progress }) {
  const observation = await read("homePastWeather", { end:query.until, count:query.count, reportedLightning:"1" });
  if (signal?.aborted) return null;
  const dates = (observation.dates ?? []).filter(date => valid(date) && date >= query.from && date <= query.until);
  const blocks = statisticsBlocks(dates), forecasts = new Map();
  let unavailable = 0;
  for (let i = 0; i < blocks.length && !signal?.aborted; i += 2) {
    progress?.(i+1, blocks.length);
    const batch = blocks.slice(i, i+2);
    const outcomes = await Promise.allSettled(batch.map(part => read("homeForecastHistory", {
      end:part.end, forecastSource, includeActuals:"0", ...elevation,
    })));
    if (signal?.aborted) return null;
    outcomes.forEach((result, index) => {
      if (result.status !== "fulfilled" || result.value.archiveUnavailable) { unavailable++; return; }
      const row = result.value.forecasts?.find(item => item.lead === query.lead);
      for (const day of row?.days ?? []) if (batch[index].dates.includes(day.date)) forecasts.set(day.date, day);
    });
  }
  return { ...scoreWeatherStatistics(dates, forecasts), unavailable, source:observation.source, radiusKm:observation.radiusKm ?? 24 };
}
const rateText = rate => rate.compared ? rate.percent + "% (" + rate.hits + " of " + rate.compared + " comparable days)" : "unavailable";
export function renderWeatherStatistics({ query, result, body, status, el }) {
  const proxy = query.forecast === "forecast-thunder";
  const primary = proxy ? result.thunder : result.exact;
  const name = proxy ? "Thunderstorm forecast (proxy)" : "Lightning forecast";
  status.textContent = name + ": " + rateText(primary);
  status.classList.add("weather-search-answer");
  const coverage = primary.compared + " of " + result.reported + " reported lightning days had a comparable forecast.";
  const lines = [coverage, query.description,
    "Reports within " + result.radiusKm + " km · " + (result.source ?? "NWS Local Storm Reports"),
    "This archive does not detect every strike. Days without a comparable forecast are excluded."];
  if (!primary.compared) lines.push(result.reported ? "No comparable " + (proxy ? "thunderstorm" : "lightning-specific") +
    " forecasts in this archive." : "No nearby reports in this window. That does not mean there was no lightning.");
  if (!proxy && result.thunder.compared) lines.push("Thunderstorm proxy: " + rateText(result.thunder) + ". This is not a lightning forecast.");
  if (result.unavailable) lines.push("Some forecast lookups failed; those days are excluded.");
  for (const line of lines) body.append(el("p", line, "weather-search-note"));
  return { ...(!proxy && !primary.compared && result.reported > 0 && result.unavailable === 0
    ? { capabilityGap:"Archive lightning-specific forecasts for verification" } : {}),
    message: name + ": " + rateText(primary) + ". " + coverage +
    (!proxy && result.thunder.compared ? " Thunderstorm proxy: " + rateText(result.thunder) + "." : "") };
}

function aggregateNumber(raw, query) {
  if (query.operation === "count") return raw;
  const unit = query.output;
  let value = raw;
  if (unit === "f") value = raw * 9 / 5 + 32;
  if (unit === "mph") value = raw / 1.609344;
  if (unit === "mps") value = raw / 3.6;
  if (["in","mm","cm"].includes(unit)) {
    const mm = query.field === "snow" ? raw * 10 : raw;
    value = unit === "in" ? mm / 25.4 : unit === "cm" ? mm / 10 : mm;
  }
  return value;
}
export function aggregateValue(raw,query) {
  return new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(aggregateNumber(raw,query)) +
    (query.operation==="count" ? raw===1 ? " day" : " days" : unitLabels[query.output]);
}
export function monthlyWeatherEvidence(query,result,estimate=query.estimate) {
  if(!Array.isArray(result?.monthRows) || !result.monthRows.some(row=>Number.isFinite(row.value)))return null;
  const rows=new Map(result.monthRows.map(row=>[row.month,row]));
  const labels=Array.from({length:12},(_,i)=>new Intl.DateTimeFormat(undefined,{month:"short",timeZone:"UTC"}).format(new Date(Date.UTC(2000,i,1))));
  const values=labels.map((_,i)=>{
    const row=rows.get(i+1);
    return row?.comparable && Number.isFinite(row.value) ? aggregateNumber(row.value,query) : null;
  });
  const unit=query.operation==="count" ? "days" : unitLabels[query.output]?.trim() ?? "";
  const label=query.title.replace(/ by month of year$/,"");
  const note=[estimate ? "Historical estimates" : "Station readings",
    result.first && result.last ? dateLabel(result.first)+"–"+dateLabel(result.last) : "",
    result.comparable+" of "+result.days+" days covered"].filter(Boolean).join(" · ")+".";
  return {label,unit,values,labels,note};
}

export async function runWeatherAggregate({ query, read, signal, body, status, el, estimateLink }) {
  const { operation, field, groups, from, until, rankYears, winterSeries, snowYear, rollingDays, preferObserved, monthOfYear } = query;
  const lookup = estimate => read("homePastWeather",{dailyAggregate:JSON.stringify({operation,field,groups,estimate,from,until,rankYears,winterSeries,snowYear,rollingDays,monthOfYear})}).catch(()=>null);
  let estimate=query.estimate, data=await lookup(estimate), stationFallback=null;
  const validSpell = row => Number.isFinite(row?.value) && valid(row.spell?.date) && valid(row.spell?.start) && valid(row.spell?.end);
  if (!signal.aborted && rollingDays && preferObserved && !estimate) {
    const station=data?.dailyAggregate;
    if(!validSpell(station) || station.comparable < station.days * .8) {
      status.textContent="Checking ERA5 for gaps in the station record…";
      const estimated=await lookup(true);
      if(validSpell(estimated?.dailyAggregate) && (!validSpell(station) || estimated.dailyAggregate.comparable>station.comparable)) {
        stationFallback=validSpell(station) ? "Station coverage was sparse" : "Nearby stations lacked a complete stretch";
        data=estimated;
        estimate=true;
      } else if(!validSpell(station) && !Number.isFinite(station?.peakDay?.value) && Number.isFinite(estimated?.dailyAggregate?.peakDay?.value)) {
        data=estimated;
        estimate=true;
        stationFallback="Nearby stations lacked usable readings";
      }
    }
  }
  if (signal.aborted) return;
  const result = data?.dailyAggregate;
  if (!result) {
    status.textContent = data?.aggregateUnavailable ?? "Couldn’t calculate this statistic from the weather archive.";
    return { message:status.textContent };
  }
  const basis = estimate ? "ERA5 estimates" : "Station measurements";
  if (rollingDays) {
    const spell=result.spell;
    const partial=result.comparable < result.days || result.unfilled > 0;
    if (!validSpell(result)) {
      const peak=result.peakDay;
      if (Number.isFinite(peak?.value) && valid(peak.date)) {
        const amount=aggregateValue(peak.value,query);
        status.textContent=amount+" · "+dateLabel(peak.date);
        body.append(el("p","Strongest available single day · "+basis+" · not a multi-day ranking","weather-search-note"));
        return {date:peak.date,anchor:shift(peak.date,-3),spellFallback:true,
          message:"The strongest available single day was "+dateLabel(peak.date)+" at "+amount+" ("+basis.toLowerCase()+"). Neither the available coverage nor that one day establishes a "+rollingDays+"-day record."};
      }
      const message=preferObserved
        ? "Nearby station records and ERA5 didn’t provide enough data to rank this window."
        : "No complete "+rollingDays+"-day stretch of "+(estimate?"historical estimates":"station readings")+" found in this period.";
      status.textContent=message;
      if (!estimate && !preferObserved) { const alternate=el("a","Try historical estimates"); alternate.href=estimateLink; body.append(alternate); }
      return {message};
    }
    const value=aggregateValue(result.value,query);
    const dates=dateLabel(spell.start)+" to "+dateLabel(spell.end);
    const measure=query.measure;
    status.textContent="";
    return { date:spell.date,anchor:spell.start,spell:{...spell,value,dates,measure,basis,partial,stationFallback,
      coverage:result.comparable+" of "+result.days+" days had readings.",
      ...(result.alternative && valid(result.alternative.date) && valid(result.alternative.start) && valid(result.alternative.end) &&
        Number.isFinite(result.alternative.value) ? { alternative:{...result.alternative,
          value:aggregateValue(result.alternative.value,query),
          dates:dateLabel(result.alternative.start)+" to "+dateLabel(result.alternative.end) } } : {})},
      message:dates+" · "+value+" "+measure+" ("+rollingDays+" consecutive days"+(estimate?", estimates":"")+")."+
        (stationFallback?" "+stationFallback+"; using labeled ERA5 estimates.":"")+
        (partial?" Some days are still missing.":"") };
  }
  if(monthOfYear && Array.isArray(result.monthRows)) {
    const monthly=monthlyWeatherEvidence(query,result,estimate);
    status.textContent="";
    return monthly ? {monthRows:result.monthRows,charts:[{kind:"line",title:query.title,labels:monthly.labels,
      series:[{name:monthly.label,values:monthly.values,unit:monthly.unit}],note:monthly.note}],
      message:"Plotted "+monthly.label.toLowerCase()+" by month. "+monthly.note}
      : {message:"No comparable daily readings for this monthly chart."};
  }
  if (winterSeries && Array.isArray(result.winterRows)) {
    const winters=result.winterRows;
    const covered=winters.filter(row=>row.comparable>0).length;
    status.textContent="";
    const partial=winters.some(row=>row.comparable<row.days);
    const note=(snowYear ? "August 1–July 31" : "December–February")+" · "+basis+" · "+winters.reduce((n,row)=>n+row.comparable,0)+"/"+
      winters.reduce((n,row)=>n+row.days,0)+" days covered. No observations = no bar.";
    const labels=winters.map(row=>row.from.slice(0,4)+"–"+row.until.slice(2,4));
    const dates=winters.map(row=>row.peakDay ?? null);
    const chart=(title,name,unit,values)=>({title,kind:"bar",labels,dates,note,series:[{name,unit,values}]});
    const snowScale=query.output==="in" ? 1/2.54 : query.output==="mm" ? 10 : 1;
    const charts=[
      ...(query.winterMetric!=="totals" ? [chart("Days with snowfall","Snowfall days","days",winters.map(row=>row.snowDays))] : []),
      ...(query.winterMetric!=="days" ? [chart("Total snowfall","Snowfall",query.output,winters.map(row=>row.snowCm===null ? null : Math.round(row.snowCm*snowScale*100)/100))] : []),
    ];
    return {charts,winterRows:winters,basis,message:covered ?
      "Plotted "+(query.winterMetric==="days" ? "snowfall days" : query.winterMetric==="totals" ? "snowfall totals" : "snowfall days and totals")+" for "+covered+" of "+query.winters+(snowYear ? " completed snow years." : " completed winters.")+
        (partial ? " Some daily records are missing." : "") : (snowYear ? "No comparable readings for these snow years." : "No comparable snowfall readings for these winters.")};
  }
  if (rankYears && Number.isFinite(result.value) && Number.isInteger(result.annual?.year)) {
    const partial=result.comparable < result.days || result.unfilled > 0;
    const value=aggregateValue(result.value,query);
    status.textContent="";
    const lead=partial ? "Highest available total: " : "";
    return {annual:{...result.annual,value,partial,basis},
      message:lead + (snowYear ? snowYearLabel(result.annual.year) : result.annual.year) + " · " + value + (estimate ? " (estimate)" : "") + "." +
        (result.annual.ties>1 ? " Tied across "+result.annual.ties+" years; showing the latest." : "") +
        (partial ? " Gaps in the record." : "")};
  }
  const coverage = result.comparable + " of " + result.days + " days had comparable readings.";
  const unavailable = !Number.isFinite(result.value);
  const partial = result.comparable < result.days;
  const clearOnly = query.groups.some(group=>group.some(check=>check.field==="clear"));
  const snowfallDays = query.operation==="count" && query.groups.length===1 && query.groups[0].length===1 &&
    query.groups[0][0].field==="snow" && query.groups[0][0].op==="gt" && query.groups[0][0].amount===0;
  const label = unavailable ? "No comparable readings" : snowfallDays
    ? result.value + (result.value===1 ? " day with snowfall" : " days with snowfall") + (partial && result.value===0 ? " in available records" : "") : clearOnly
    ? result.value + (result.value === 1 ? " estimated clear day" : " estimated clear days") : aggregateValue(result.value,query);
  const when = result.date && valid(result.date) ? " · " + dateLabel(result.date) : "";
  const pending = result.unfilled ? " Some source windows are still missing." : "";
  status.textContent = label + when;
  status.classList.add("weather-search-answer");
  body.append(el("p", query.description, "weather-search-note"));
  if (clearOnly) body.append(el("p", "Uses ERA5’s daily clear-weather classification, not measured sunshine or an all-day guarantee.", "weather-search-note"));
  if (!estimate && (field === "wind" || field === "gust" || groups.flat().some(test=>["wind","gust"].includes(test.field))))
    body.append(el("p", "Station wind uses the fastest 2-minute speed; gust uses the fastest 5-second speed.", "weather-search-note"));
  body.append(el("p", coverage + pending, "weather-search-note"));
  if (!estimate && partial) {
    const alternative = el("a", "Use historical estimates instead");
    alternative.href = estimateLink;
    body.append(alternative);
  }
  const bestDay = !unavailable && (operation === "max" || operation === "min") && when && result.date >= from && result.date <= until;
  const key = { high:"high",low:"low",rain:"rainMm",snow:"snowfallCm",precip:"precipitationMm",wind:"windKmh",gust:"gustKmh" }[field];
  const source = typeof result.source === "string" && result.source ? result.source : basis;
  const amount = query.output === "in" ? label.replace(/ in$/,"″") : label;
  const kind = estimate ? "Historical estimate" : "Measured";
  const note = pending ? "Some source windows unavailable" : partial ? result.comparable + " of " + result.days + " days covered" : "";
  const effect = result.value > 0 ? ({ snow:"snow", rain:"rain", wind:"wind", gust:"wind" }[field] ?? "") : "";
  const dated = bestDay && key ? { date:result.date, match:{ date:result.date, kind:estimate ? "estimate" : "station",
      source, [key]:result.value },
    preview:{ value:amount,date:result.date,source,kind,note,effect },
  } : {};
  return { ...dated, message: unavailable ? label + ". " + coverage + pending :
    label + when + " (" + basis + (partial ? ", partial coverage" : "") + "). " + coverage + pending };
}

/** Compile structured tool arguments with the same parser as typed weather paths. */
export function compileArchiveStatistics(input,today) {
  if(!input || typeof input!=="object" || Array.isArray(input) || !valid(today) ||
     Object.keys(input).some(key=>!["series","groupBy","window","from","through","source","place"].includes(key)) ||
     !Array.isArray(input.series) || !input.series.length || input.series.length>8) return null;
  const {series,groupBy="none",window,from,through,source="observed"}=input;
  if(!["none","month-of-year"].includes(groupBy) || !["observed","estimate"].includes(source))return null;
  if((from!==undefined || through!==undefined) && (window!==undefined || !valid(from) || !valid(through)))return null;
  const period=from ? "from/"+from+"/to/"+through : window ?? (groupBy==="month-of-year" ? "all-history" : "last-365-days");
  if(!/^(?:all-history|this-year|last-year|last-winter|this-calendar-year|last-calendar-year|(?:calendar-)?year-\d{4}|last-\d{1,4}-days|from\/\d{4}-\d\d-\d\d\/to\/\d{4}-\d\d-\d\d)$/.test(period))return null;
  const paths=[];
  for(const item of series) {
    if(!item || typeof item!=="object" || Object.keys(item).some(key=>!["operation","metric","unit"].includes(key)))return null;
    const {operation,metric,unit}=item;
    if(!["avg","min","max","sum"].includes(operation) || !Object.hasOwn(unitsByMetric,metric) || !unitsByMetric[metric].includes(unit))return null;
    const path="/stats/"+operation+"/"+metric+"/"+unit+(groupBy==="month-of-year" ? "/by-month-of-year" : "")+
      "/past"+(source==="estimate" ? "/estimates" : "")+"/"+period;
    if(parseWeatherStatistics(path,today)?.aggregate!==true)return null;
    if(!paths.includes(path))paths.push(path);
  }
  return paths;
}
