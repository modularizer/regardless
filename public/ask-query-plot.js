import { askChartKinds, validateAskChart } from "./home-ask-chart.js";

const object=value=>value && typeof value==="object" && !Array.isArray(value);
const cleaned=(value,max)=>typeof value==="string" ? value.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,max) : "";
const numeric=value=>typeof value==="number" && Number.isFinite(value) ? value :
  typeof value==="string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
  Number.isFinite(Number(value)) ? Number(value) : null;

/** Bind any SQL rowset to the existing chart grammar without model-copied values. */
export function bindQueryPlot(result,spec) {
  if(!object(spec) || !askChartKinds.includes(spec.kind) || !Array.isArray(result?.columns) || !Array.isArray(result.rows) ||
    !Array.isArray(spec.series) || !spec.series.length || spec.series.length>8)return null;
  const rows=result.rows.filter(row=>Array.isArray(row) && row.length===result.columns.length).slice(0,96);
  const lookup=name=>typeof name==="string" && result.columns.filter(col=>col===name).length===1 ? result.columns.indexOf(name) : -1;
  if(!rows.length)return null;
  const labelsIndex=lookup(spec.labels), xIndex=lookup(spec.x), dateIndex=lookup(spec.dates);
  if(spec.labels!==undefined && labelsIndex<0 || spec.x!==undefined && xIndex<0 || spec.dates!==undefined && dateIndex<0)return null;
  const labels=rows.map((row,index)=>{
    if(labelsIndex<0)return String(index+1);
    const value=row[labelsIndex];
    const month=numeric(value);
    if(spec.labelFormat==="month-name" && Number.isInteger(month) && month>=1 && month<=12)
      return new Intl.DateTimeFormat(undefined,{month:"short",timeZone:"UTC"}).format(new Date(Date.UTC(2000,month-1,1)));
    return (value===null || value===undefined ? "—" : String(value)).slice(0,72);
  });
  const series=[];
  for(const s of spec.series){
    const index=lookup(s?.column);
    if(index<0)return null;
    series.push({name:cleaned(s.name,60)||s.column,unit:cleaned(s.unit,20),values:rows.map(row=>numeric(row[index])),
      ...(s.mark ? {mark:s.mark} : {})});
  }
  const note=[cleaned(spec.note,100),
    result.truncated ? "Showing the first "+rows.length+" rows." : ""].filter(Boolean).join(" · ");
  return validateAskChart({kind:spec.kind,title:cleaned(spec.title,100)||"Archive query results",labels,series,note,
    ...(xIndex>=0 ? {x:rows.map(row=>numeric(row[xIndex]))} : {}),
    ...(dateIndex>=0 ? {dates:rows.map(row=>typeof row[dateIndex]==="string" ? row[dateIndex].slice(0,10) : null)} : {})});
}
