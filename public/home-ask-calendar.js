// Build dates from the selected location's ISO day, never from the model's clock.
const weekdays=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const delta=86400000;
export function askForecastCalendar(today){
  const start=Date.parse(today+"T00:00:00Z");
  if(!Number.isFinite(start))return [];
  return Array.from({length:16},(_,i)=>{
    const ms=start+i*delta;
    return [iso(ms),weekdays[new Date(ms).getUTCDay()]];
  });
}

// Bare weekdays are ambiguous in historical questions. Anchor them only
// for explicit forecast questions without a conflicting calendar range.
export function explicitForecastWeekdays(question,today){
  if(!/\b(?:forecast|will|would|should|can|could|tomorrow|upcoming|this weekend|(?:this|next)\s+(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/i.test(question) ||
    /\b(?:last|ago|previous|yesterday|observed|measured|recorded)\b|\b\d{4}-\d\d-\d\d\b/i.test(question))return [];
  const week=askForecastCalendar(today);
  const names=[...question.matchAll(/\b(?:next\s+|this\s+)?(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/gi)];
  if(!names.length||names.length>4)return [];
  return [...new Set(names.flatMap(([phrase,name])=>{
    const start=/^next /i.test(phrase) ? 1 : 0;
    const match=week.slice(start).find(([,day])=>day.toLowerCase()===name.toLowerCase());
    return match ? [match[0]] : [];
  }))].sort();
}

export const forecastComparisonGoals=Object.freeze(["lowest_gusts","least_precipitation","dry_and_calm","warmest","coolest","show_readings"]);
export function requestedClockTimes(question) {
  const hourMinute=(h,m)=>[h,m].map(n=>String(n).padStart(2,"0")).join(":");
  const local=[];
  for(const [,h,m,period] of question.matchAll(/\b(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b/gi))
    local.push(hourMinute(Number(h)%12+(period.toLowerCase()==="p"?12:0),Number(m??0)));
  for(const [,h,m] of question.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]\.?m\b)/gi))
    local.push(hourMinute(Number(h),Number(m)));
  return [...new Set(local)].sort();
}
