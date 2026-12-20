import { randomUUID } from "node:crypto";

/** One browser stream, one ephemeral capability, and a closed set of weather UI operations. */
const sessions=new Map<string,ReturnType<typeof buildSession>>();
const targets=new Set(["grid","date","cell","result","readings"]);
const effects=new Set(["circle","highlight","pulse","snow","rain","wind"]);
type WeatherRequest = {tool:"inspect-ui"|"annotate-ui";target:string;date?:string;lead?:number;offset?:number;effect?:string};
type Request = WeatherRequest | {tool:"dom-script";code:string};
const object = (raw:unknown):Record<string,unknown> =>
  raw && typeof raw==="object" && !Array.isArray(raw) ? raw as Record<string,unknown> : {};
const date=(v:unknown):v is string=>typeof v==="string" && /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString().slice(0,10)===v;
const integer=(v:unknown,lower:number,upper:number):v is number=>
  typeof v==="number" && Number.isInteger(v) && v>=lower && v<=upper;

function decode(raw:unknown):Request|null {
  const body=object(raw);
  if(body.tool==="dom-script")return Object.keys(body).length===2 && typeof body.code==="string" && body.code.trim() && body.code.length<=6000
    ? {tool:"dom-script",code:body.code} : null;
  const { tool,target,date:day,lead,offset,effect,...extra }=object(raw);
  if(Object.keys(extra).length || typeof target!=="string" || !targets.has(target))return null;
  if(tool==="inspect-ui") {
    if(effect!==undefined || lead!==undefined || day!==undefined && !date(day) || offset!==undefined && !integer(offset,0,150))return null;
    return {tool,target,...(typeof day==="string" ? {date:day} : {}),...(typeof offset==="number" ? {offset} : {})};
  }
  if(tool!=="annotate-ui" || typeof effect!=="string" || !effects.has(effect) || offset!==undefined)return null;
  if(target==="date" || target==="cell") {
    if(!date(day) || (target==="cell" ? !integer(lead,-1,10) : lead!==undefined))return null;
    return {tool,target,effect,date:day,...(typeof lead==="number" ? {lead} : {})};
  }
  return day===undefined && lead===undefined ? {tool,target,effect} : null;
}
function buildSession(key:string,emit:(event:object)=>void) {
  type Item={request:Request; finish:(data:object)=>void};
  const pending=new Map<string,Item>();
  const seen=new Set<string>();
  const id=(target:string,day?:string,lead?:number)=>JSON.stringify([target,day??null,lead??null]);
  return {
    key,
    close(){
      sessions.delete(key);
      for(const item of pending.values())item.finish({status:"tab-closed"});
      pending.clear();
    },
    request(raw:unknown) {
      const request=decode(raw);
      if(!request)return Promise.resolve({status:"invalid-ui-request"});
      if(pending.size>=4)return Promise.resolve({status:"ui-busy",detail:"Wait for a pending live-tab operation to finish."});
      if(request.tool==="annotate-ui" && !seen.has(id(request.target,request.date,request.lead)))
        return Promise.resolve({status:"not-inspected",detail:"Inspect the exact visible target in this tab before applying a mark."});
      const requestId=randomUUID();
      return new Promise<object>(resolve=>{
        const timer=setTimeout(()=>finish({status:"tab-did-not-answer"}),7000);
        function finish(data:object) { clearTimeout(timer); pending.delete(requestId);resolve(data); }
        pending.set(requestId,{request,finish});
        emit({type:"ui-request",key,id:requestId,request});
      });
    },
    respond(requestId:string,raw:unknown) {
      const item=pending.get(requestId);
      if(!item || JSON.stringify(raw??null).length>3500)return false;
      if(item.request.tool==="dom-script"){
        const {status,changed,value,error,viewportChanges}=object(raw);
        item.finish({status:["complete","stopped","timeout","script-error","invalid-script"].includes(String(status)) ? status : "invalid-result",
          changed:integer(changed,0,96) ? changed : 0,
          ...(integer(viewportChanges,0,72) && viewportChanges<=Number(changed) ? {viewportChanges} : {}),
          ...(value!==undefined ? {value} : {}),...(typeof error==="string" ? {error:error.slice(0,180)} : {})});
        return true;
      }
      if(item.request.tool==="annotate-ui"){
        item.finish(object(raw).applied===true ? {status:"applied",target:item.request} : {status:"target-not-visible"});
        return true;
      }
      // Only pass the public, schema-shaped snapshot produced by the weather grid.
      const data=object(raw);
      const cells=(Array.isArray(data.cells)?data.cells:[]).slice(0,16).flatMap(rawCell=>{
        const c=object(rawCell);
        if(!date(c.date)||!integer(c.lead,-1,10)||typeof c.label!=="string"||
          !["station","estimate","current","forecast"].includes(String(c.reading)))return [];
        seen.add(id("cell",c.date,c.lead));
        return [{date:c.date,lead:c.lead,reading:c.reading,label:c.label.slice(0,230),
          ...(typeof c.temperature==="string" ? {temperature:c.temperature.slice(0,12)} : {}),
          ...(typeof c.low==="string" ? {low:c.low.slice(0,12)} : {})}];
      });
      const days=(Array.isArray(data.dates)?data.dates:[]).slice(0,30).filter(date);
      for(const day of days)seen.add(id("date",day));
      const available=(Array.isArray(data.targets)?data.targets:[]).slice(0,5)
        .filter((s):s is string=>typeof s==="string" && targets.has(s));
      for(const target of available)if(target!=="date" && target!=="cell")seen.add(id(target));
      item.finish({status:available.includes(item.request.target) ? "found" : "missing",
        selectedDate:date(data.selectedDate)?data.selectedDate:null,targets:available,dates:days,cells,
        visibleCount:integer(data.visibleCount,0,150)?data.visibleCount:cells.length,
        nextOffset:integer(data.nextOffset,0,150)?data.nextOffset:null});
      return true;
    },
  };
}
export function openAskLiveRelay(emit:(event:object)=>void) {
  if(sessions.size>=8)return null;
  const key=randomUUID();
  const session=buildSession(key,emit);
  sessions.set(key,session);
  return session;
}
export function askLiveRelay(body:unknown) {
  const data=object(body);
  return typeof data.key==="string" ? sessions.get(data.key) : undefined;
}
export function askLiveData(body:unknown) { return object(body); }
