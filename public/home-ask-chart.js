import { readWeatherUnits } from "./weather-units.js";
// Shared bounded data-to-display grammar. No HTML, links, scripts or arbitrary styles.
export const askChartKinds=["line","step","bar","stacked","area","scatter","range","heatmap","histogram","box","pie","table"];
const ordinaryMarks=["line","step","bar","area","scatter"];
const finite=Number.isFinite;
const safeText=(s,n)=>typeof s==="string" ? s.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,n) : "";
const number=v=>typeof v==="number" && finite(v) && Math.abs(v)<=1e12;
const date=v=>typeof v==="string" && /^\d{4}-\d\d-\d\d$/.test(v) && finite(Date.parse(v)) &&
  new Date(Date.parse(v)).toISOString().slice(0,10)===v;
const allowedKeys=(item,keys)=>item && typeof item==="object" && !Array.isArray(item) && Object.keys(item).every(k=>keys.includes(k));
export function validateAskChart(raw) {
  if(!allowedKeys(raw,["title","kind","labels","series","dates","x","note","location"]) ||
    !askChartKinds.includes(raw.kind) || !Array.isArray(raw.labels) || !raw.labels.length || raw.labels.length>96 ||
    raw.labels.some(v=>typeof v!=="string" || !safeText(v,1)) ||
    !Array.isArray(raw.series) || !raw.series.length || raw.series.length>8) return null;
  const labels=raw.labels.map(v=>safeText(v,72));
  const title=safeText(raw.title,100);
  if(!title)return null;
  const series=[];
  for(const row of raw.series){
    if(!allowedKeys(row,["name","unit","mark","values"]) || !Array.isArray(row.values) || row.values.length!==labels.length ||
      row.values.some(v=>v!==null && !number(v)) || !safeText(row.name,1) ||
      (row.mark!==undefined && (!ordinaryMarks.includes(raw.kind) || !ordinaryMarks.includes(row.mark))))return null;
    series.push({name:safeText(row.name,60),unit:safeText(row.unit,20),values:[...row.values],...(row.mark ? {mark:row.mark}: {})});
  }
  const units=new Set(series.map(s=>s.unit).filter(Boolean));
  if(raw.kind!=="table" && units.size>1)return null;
  if(raw.kind==="pie" && (series.length!==1 || labels.length>16 || series[0].values.some(v=>v!==null && v<0)))return null;
  if(raw.kind==="range" && (series.length!==2 || series[0].values.some((v,i)=>v!==null && series[1].values[i]!==null && v>series[1].values[i])))return null;
  if(raw.x!==undefined && (!Array.isArray(raw.x) || raw.x.length!==labels.length || raw.x.some(v=>!number(v)) ||
    !(raw.kind==="scatter" || ordinaryMarks.includes(raw.kind) && series.some(s=>s.mark==="scatter"))))return null;
  if(raw.dates!==undefined && (!Array.isArray(raw.dates) || raw.dates.length!==labels.length || raw.dates.some(v=>v!==null && !date(v))))return null;
  const location=safeText(raw.location,96);
  if(location && (!/^[\p{L}\p{M}][\p{L}\p{M} .,'’-]+$/u.test(location) || /\b(?:my|our|home|address|private)\b/i.test(location)))return null;
  return {title,kind:raw.kind,labels,series,...(raw.dates ? {dates:[...raw.dates]} : {}),...(raw.x ? {x:[...raw.x]} : {}),
    ...(location ? {location} : {}),...(raw.note ? {note:safeText(raw.note,210)} : {})};
}
const tempScale=unit=>/^(?:°\s*f|℉|deg(?:ree(?:s)?)?\.?\s*f(?:ahrenheit)?|fahrenheit|f)$/i.test(unit) ? "f" :
  /^(?:°\s*c|℃|deg(?:ree(?:s)?)?\.?\s*c(?:elsius)?|celsius|c)$/i.test(unit) ? "c" : "";
const temperatureLabel=/°\s*[cf]\b|[℃℉]|\b(?:celsius|fahrenheit)\b/gi;
const tempNumberFormat=new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
/** Convert displayed values together with their units. Saved chart data stays in its original units. */
export function displayAskChartUnits(model,temperature=readWeatherUnits().temperature) {
  const preferred=temperature==="c" ? "c" : "f";
  let converted=false;
  const titleScale=Array.from(model.title.matchAll(temperatureLabel)).map(match=>tempScale(match[0]));
  const series=model.series.map(row=>{
    const source=tempScale(row.unit) ||
      (!row.unit && titleScale.length===1 && /\b(?:temp(?:erature)?|hi(?:gh)?|lo(?:w)?|degrees?)\b/i.test(row.name) ? titleScale[0] : "");
    if(!source)return row;
    if(source!==preferred)converted=true;
    const difference=/\b(?:difference|delta|anomal(?:y|ies)|revision|error|bias|spread|change)\b/i.test(row.name+" "+model.title);
    const offset=difference ? 0 : 32;
    return {...row,unit:"°"+preferred.toUpperCase(),name:row.name.replace(temperatureLabel,"°"+preferred.toUpperCase()),
      values:source===preferred ? row.values : row.values.map(value=>value===null ? null :
        Number((preferred==="f" ? value*1.8+offset : (value-offset)/1.8).toFixed(6)))};
  });
  return {...model,series,...(converted ? {title:model.title.replace(temperatureLabel,"°"+preferred.toUpperCase())} : {})};
}
const chartRefreshers=new WeakMap();
globalThis.document?.addEventListener("weather-unit-change",()=>{
  document.querySelectorAll(".weather-ask-chart").forEach(figure=>chartRefreshers.get(figure)?.());
});
const node=(name,cls,text)=>{
  const element=document.createElement(name);
  if(cls)element.className=cls;
  if(text!==undefined)element.textContent=text;
  return element;
};
const ns="http://www.w3.org/2000/svg";
const make=(tag,attrs={},text)=>{
  const element=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))element.setAttribute(key,String(value));
  if(text!==undefined)element.textContent=text;
  return element;
};
const palette=["#83dedb","#a6bbff","#ffc58c","#e9aeec","#c2db88","#f3a8a1","#8dc3ff","#cfb6a0"];
const fmt=new Intl.NumberFormat(undefined,{maximumFractionDigits:2});
const valueText=(value,unit)=>value===null ? "No data" : (tempScale(unit) ? tempNumberFormat : fmt).format(value)+(unit ? " "+unit : "");
const color=i=>palette[i%palette.length];
export function orderTooltipRows(rows) {
  return [...rows].sort((a,b)=>a.value===null ? (b.value===null ? 0 : 1) : b.value===null ? -1 : b.value-a.value);
}
const quantile=(values,p)=>{
  const x=(values.length-1)*p,ix=Math.floor(x);
  return values[ix]+(values[Math.ceil(x)]-values[ix])*(x-ix);
};
function histogram(model){
  const values=model.series.flatMap(row=>row.values.filter(number));
  if(!values.length)return null;
  const min=Math.min(...values),max=Math.max(...values);
  const n=min===max ? 1 : Math.min(16,Math.max(4,Math.ceil(Math.sqrt(values.length))));
  const gap=(max-min)/n;
  const labels=Array.from({length:n},(_,i)=>gap===0 ? fmt.format(min) : fmt.format(min+gap*i)+"–"+fmt.format(min+gap*(i+1)));
  const unit=model.series[0]?.unit;
  return {title:model.title,kind:"bar",labels,series:model.series.map(({name,values:source})=>{
    const counts=Array(n).fill(0);
    for(const value of source.filter(number))counts[gap===0 ? 0 : Math.min(n-1,Math.floor((value-min)/gap))]++;
    return {name:unit ? name+" ("+unit+")" : name,unit:"count",values:counts};
  })};
}
let chartSerial=0;

/** One non-native tooltip and roving keyboard focus per chart. */
function chartInspect(wrap,svg,targets) {
  const tip=node("div","weather-ask-chart-tooltip");
  tip.id="ask-chart-tip-"+(++chartSerial);
  tip.setAttribute("role","tooltip");
  tip.hidden=true;
  const focused=wrap.contains(document.activeElement) ? [...wrap.querySelectorAll(".weather-ask-chart-target")].indexOf(document.activeElement) : -1;
  wrap.replaceChildren(svg,tip);
  if(!targets.length)return;
  let revealed=-1, tabbable=0, pinned=-1, lastPointer="";
  function show(index) {
    const item=targets[index];
    if(!item)return;
    if(revealed===index && !tip.hidden)return;
    if(revealed>=0)targets[revealed].el.removeAttribute("data-chart-active");
    revealed=index;
    item.el.setAttribute("data-chart-active","");
    tip.replaceChildren(node("strong","",item.title));
    if(item.subtitle)tip.append(node("small","",item.subtitle));
    if(item.rows.length){
      const list=node("dl","");
      for(const {name,value,unit,series} of item.rows){
        const term=node("dt","",name);
        if(Number.isInteger(series)){
          const dot=node("i","");
          dot.style.setProperty("--series-color",color(series));term.prepend(dot);
        }
        list.append(term,node("dd","",valueText(value,unit)));
      }
      tip.append(list);
    }
    if(item.open)tip.append(node("small","",lastPointer==="touch" ? "Tap again for forecast history" : "Open forecast history"));
    tip.hidden=false;
    const bounds=wrap.getBoundingClientRect(), anchor=item.el.getBoundingClientRect();
    const center=(anchor.left+anchor.right)/2-bounds.left;
    const above=(item.center ? (anchor.top+anchor.bottom)/2 : anchor.top)-bounds.top-8;
    const below=(item.center ? (anchor.top+anchor.bottom)/2 : anchor.bottom)-bounds.top+8;
    tip.style.left=Math.max(4,Math.min(center-tip.offsetWidth/2,bounds.width-tip.offsetWidth-4))+"px";
    tip.style.top=(above>=tip.offsetHeight+3 ? above-tip.offsetHeight :
      Math.max(0,Math.min(below,bounds.height-tip.offsetHeight)))+"px";
  }
  function hide() {
    if(revealed>=0)targets[revealed].el.removeAttribute("data-chart-active");
    revealed=-1;
    tip.hidden=true;
  }
  function move(next) {
    targets[tabbable].el.setAttribute("tabindex","-1");
    tabbable=next;
    targets[next].el.setAttribute("tabindex","0");
    targets[next].el.focus({preventScroll:true});
  }
  targets.forEach((item,i)=>{
    const el=item.el;
    el.classList.add("weather-ask-chart-target");
    el.setAttribute("tabindex",i===0 ? "0" : "-1");
    el.setAttribute("role",item.open ? "button" : "img");
    el.setAttribute("aria-label",[item.title,item.subtitle,...item.rows.map(({name,value,unit})=>name+" "+valueText(value,unit)),
      item.open ? "Show forecast history" : ""].filter(Boolean).join(". "));
    el.addEventListener("pointerenter",event=>{
      if(event.pointerType==="touch")return;
      lastPointer=event.pointerType;
      show(i);
    });
    el.addEventListener("pointerdown",event=>{lastPointer=event.pointerType;});
    el.addEventListener("focus",()=>{if(lastPointer!=="touch")show(i);});
    el.addEventListener("click",()=>{
      if(lastPointer==="touch"){
        if(pinned===i){
          pinned=-1;
          if(item.open)item.open();
          else hide();
        } else {pinned=i;show(i);}
      } else if(item.open)item.open();
      else {pinned=i;show(i);}
    });
    el.addEventListener("keydown",event=>{
      lastPointer="";
      const moves={ArrowLeft:i-1,ArrowUp:i-1,ArrowRight:i+1,ArrowDown:i+1,Home:0,End:targets.length-1};
      if(Object.hasOwn(moves,event.key)){
        event.preventDefault();
        pinned=-1;
        move(Math.max(0,Math.min(targets.length-1,moves[event.key])));
      } else if(event.key==="Escape"){
        event.preventDefault();event.stopPropagation();pinned=-1;hide();
      } else if(event.key==="Enter" || event.key===" "){
        event.preventDefault();
        if(item.open)item.open();
        else {pinned=i;show(i);}
      }
    });
  });
  wrap.onpointerleave=()=>{
    if(pinned>=0)show(pinned);
    else if(!targets.some(item=>item.el===document.activeElement))hide();
  };
  wrap.onfocusout=event=>{
    if(!wrap.contains(event.relatedTarget) && pinned<0)hide();
  };
  if(focused>=0)move(Math.min(focused,targets.length-1));
}
function svgSeries(model,onDate,W,height) {
  if(model.kind==="histogram") {
    const bins=histogram(model);
    return bins ? svgSeries(bins,onDate,W,height) : null;
  }
  const all=model.series.flatMap(s=>s.values.filter(number));
  if(!all.length)return null;
  const {series,labels,kind}=model;
  const L=kind==="heatmap" ? Math.min(94,W*.25) : 46,R=W-12,T=14,B=height-24;
  const targets=[];
  const target=(el,title,rows,open,subtitle,center=false)=>targets.push({el,title,rows:orderTooltipRows(rows),open,subtitle,center});
  const svg=make("svg",{viewBox:"0 0 "+W+" "+height,role:"group","aria-label": model.title+" chart"});
  const n=labels.length;
  const dx=(R-L)/n;
  const minX=model.x ? Math.min(...model.x) : 0,maxX=model.x ? Math.max(...model.x) : 0;
  const x=i=>model.x && maxX!==minX ? L+(R-L)*(model.x[i]-minX)/(maxX-minX) : L+dx*(i+.5);
  const open=i=>model.dates?.[i] && onDate ? ()=>onDate(model.dates[i],model.location) : null;
  const tooltipRow=(name,value,unit,series)=>({name,value,unit,series});
  const row=(i,k)=>tooltipRow(series[k].name,series[k].values[i],series[k].unit,k);
  let lo=Math.min(...all),hi=Math.max(...all);
  if(kind==="pie"){
    const total=all.reduce((sum,v)=>sum+v,0);
    if(total<=0)return null;
    const cx=W/2,cy=height/2,radius=Math.max(14,Math.min(W,height)*.32),circumference=2*Math.PI*radius;
    let offset=0;
    for(const [i,v] of series[0].values.entries()){
      if(!(v>0))continue;
      const arc=v/total*circumference;
      const ring=make("circle",{cx,cy,r:radius,fill:"none",stroke:color(i),"stroke-width":radius*.46,
        "stroke-dasharray":arc+" "+Math.max(0,circumference-arc),"stroke-dashoffset":-offset,transform:"rotate(-90 "+cx+" "+cy+")"});
      target(ring,labels[i],[tooltipRow(series[0].name,v,series[0].unit,i)],open(i),fmt.format(v/total*100)+"% of total",true);
      svg.append(ring);
      offset+=arc;
    }
    svg.append(make("text",{x:cx,y:cy+4,"text-anchor":"middle",class:"weather-ask-chart-axis"},fmt.format(total)));
    return {svg,targets};
  }
  if(kind==="stacked") {
    const totals=labels.map((_,i)=>series.reduce(([p,m],row)=>{
      const v=row.values[i]??0;return [p+Math.max(0,v),m+Math.min(0,v)];
    },[0,0]));
    hi=Math.max(...totals.map(p=>p[0]));lo=Math.min(...totals.map(p=>p[1]));
  }
  if(["bar","area"].includes(kind) || series.some(s=>["bar","area"].includes(s.mark))){lo=Math.min(lo,0);hi=Math.max(hi,0);}
  const span=hi-lo||1;
  const y=v=>B-(B-T)*(v-lo)/span;
  const tick=(text,at)=>svg.append(make("text",{x:at,y:B+16,"text-anchor":"middle",class:"weather-ask-chart-axis"},text));
  if(kind!=="box"){
    const stride=Math.max(1,Math.ceil(n/6));
    labels.forEach((v,i)=>{if(i%stride===0)tick(v.length>12?v.slice(0,11)+"…":v,x(i));});
  }
  if(kind==="heatmap"){
    const dy=(B-T)/series.length;
    series.forEach((s,k)=>{
      svg.append(make("text",{x:L-6,y:T+dy*(k+.63),"text-anchor":"end",class:"weather-ask-chart-axis"},s.name.slice(0,14)));
      s.values.forEach((v,i)=>{
        const shade=v===null ? .08 : .23+.73*(v-lo)/span;
        const mark=make("rect",{x:L+i*dx+1,y:T+k*dy+1,width:Math.max(1,dx-2),height:Math.max(1,dy-2),rx:2,fill:color(k),opacity:shade});
        target(mark,labels[i],[row(i,k)],open(i),null,true);svg.append(mark);
      });
    });
    return {svg,targets};
  }
  for(let i=0;i<=4;i++){
    const v=lo+(hi-lo)*i/4,yy=y(v);
    if(i>0 && hi===lo)break;
    svg.append(make("line",{x1:L,x2:R,y1:yy,y2:yy,class:"weather-ask-chart-rule"}),
      make("text",{x:L-5,y:yy+4,"text-anchor":"end",class:"weather-ask-chart-axis"},(tempScale(series[0]?.unit) ? tempNumberFormat : fmt).format(v)));
  }
  if(kind==="box"){
    series.forEach((s,k)=>{
      const values=s.values.filter(number).sort((a,b)=>a-b);
      if(!values.length)return;
      const center=L+(R-L)*(k+.5)/series.length,h=18;
      const q1=quantile(values,.25),med=quantile(values,.5),q3=quantile(values,.75);
      svg.append(make("line",{x1:center,x2:center,y1:y(values.at(-1)),y2:y(values[0]),stroke:color(k)}));
      const box=make("rect",{x:center-h/2,y:y(q3),width:h,height:Math.max(1,y(q1)-y(q3)),fill:color(k),opacity:.6});
      const hit=make("rect",{x:center-14,y:Math.max(T,y(values.at(-1))-4),width:28,
        height:Math.max(8,y(values[0])-y(values.at(-1))+8),fill:"transparent",class:"weather-ask-chart-hit"});
      target(hit,s.name,[tooltipRow("Minimum",values[0],s.unit,k),tooltipRow("Lower quartile",q1,s.unit,k),
        tooltipRow("Median",med,s.unit,k),tooltipRow("Upper quartile",q3,s.unit,k),
        tooltipRow("Maximum",values.at(-1),s.unit,k)],null,values.length+" values",true);
      svg.append(box,make("line",{x1:center-h/2,x2:center+h/2,y1:y(med),y2:y(med),stroke:"#fff"}));
      svg.append(hit);
      tick(s.name.slice(0,14),center);
    });
    return {svg,targets};
  }
  if(kind==="range"){
    for(let i=1;i<n;i++){
      const vals=[series[0].values[i-1],series[0].values[i],series[1].values[i],series[1].values[i-1]];
      if(vals.every(number)){
        const pts=vals.map((v,k)=>(k===0||k===3?x(i-1):x(i))+","+y(v)).join(" ");
        svg.append(make("polygon",{points:pts,fill:color(0),opacity:.4}));
      }
    }
  }
  const sumP=Array(n).fill(0),sumM=Array(n).fill(0);
  const barCount=series.filter(s=>(s.mark??kind)==="bar").length;
  let groupIndex=0;
  series.forEach((s,k)=>{
    const markKind=s.mark??kind;
    if(["stacked","bar"].includes(markKind)) {
      const width=Math.max(1,dx*.72/(markKind==="bar" ? Math.max(1,barCount) : 1));
      const slot=markKind==="bar" ? groupIndex++ : 0;
      s.values.forEach((v,i)=>{
        if(v===null)return;
        const sum=v>=0 ? sumP : sumM;
        const bottom=markKind==="stacked" ? sum[i] : 0;
        if(markKind==="stacked")sum[i]+=v;
        const xx=L+i*dx+dx*.14+slot*width;
        const mark=make("rect",{x:xx,y:y(Math.max(v+bottom,bottom)),width:Math.max(.7,width-1),
          height:Math.max(1,Math.abs(y(v+bottom)-y(bottom))),rx:1.5,fill:color(k)});
        svg.append(mark);
      });
      return;
    }
    if(markKind==="area"){
      for(let i=1;i<n;i++){
        const a=s.values[i-1],b=s.values[i];
        if(a===null || b===null)continue;
        svg.append(make("polygon",{points:`${x(i-1)},${y(0)} ${x(i-1)},${y(a)} ${x(i)},${y(b)} ${x(i)},${y(0)}`,fill:color(k),opacity:.23}));
      }
    }
    if(markKind!=="scatter"){
      let path="",last=null;
      s.values.forEach((v,i)=>{
        if(v===null){last=null;return;}
        path+=last===null ? `M${x(i)},${y(v)} ` : markKind==="step" ? `H${x(i)} V${y(v)} ` : `L${x(i)},${y(v)} `;
        last=v;
      });
      if(path)svg.append(make("path",{d:path,fill:"none",stroke:color(k),"stroke-width":2,"vector-effect":"non-scaling-stroke"}));
    }
    s.values.forEach((v,i)=>{
      if(v===null)return;
      const mark=make("circle",{cx:x(i),cy:y(v),r:markKind==="scatter" ? 3.6 : 2.2,fill:color(k)});
      svg.append(mark);
      if(markKind==="scatter"){
        const hit=make("circle",{cx:x(i),cy:y(v),r:9,fill:"transparent",class:"weather-ask-chart-hit"});
        target(hit,labels[i],[row(i,k)],open(i),model.x ? "x: "+fmt.format(model.x[i]) : null,true);
        svg.append(hit);
      }
    });
  });
  if(kind!=="scatter") {
    for(let i=0;i<n;i++){
      const hasData=series.some(s=>s.values[i]!==null);
      const hit=make("rect",{x:L+i*dx,y:T,width:dx,height:B-T,fill:"transparent",class:"weather-ask-chart-band"});
      // A generous category target works even for tiny dots, between lines, or on touch.
      target(hit,labels[i],series.map((_,k)=>row(i,k)),hasData ? open(i) : null,null,true);
      svg.append(hit);
    }
    for(const item of targets)if(item.el.tagName.toLowerCase()==="circle" && item.el.classList.contains("weather-ask-chart-hit"))svg.append(item.el);
  }
  return {svg,targets};
}
function chartTable(model,onDate){
  const wrap=node("div","weather-ask-chart-table");
  const table=node("table"),head=node("thead"),cols=node("tr"),body=node("tbody");
  cols.append(node("th","",model.x ? "Label / x" : "Period"));
  model.series.forEach(s=>cols.append(node("th","",s.name+(s.unit?" ("+s.unit+")":""))));
  head.append(cols);
  for(const [i,label] of model.labels.entries()){
    const row=node("tr"),title=node("th");
    title.scope="row";
    const caption=label+(model.x ? " · "+fmt.format(model.x[i]) : "");
    if(model.dates?.[i] && onDate){
      const button=node("button","",caption);button.type="button";button.onclick=()=>onDate(model.dates[i],model.location);
      title.append(button);
    } else title.textContent=caption;
    row.append(title);
    model.series.forEach(s=>row.append(node("td","",s.values[i]===null ? "No data" : (tempScale(s.unit) ? tempNumberFormat : fmt).format(s.values[i]))));
    body.append(row);
  }
  table.append(head,body);wrap.append(table);return wrap;
}
export function makeAskChart(raw,onDate){
  const original=validateAskChart(raw);
  if(!original)return null;
  const figure=node("figure","weather-ask-chart");
  // The live DOM can resize this frame with ordinary CSS. Replot against
  // the actual box, rather than stretching SVG text and pointer targets.
  const wrap=node("div","weather-ask-chart-plot");
  let model,lastSize="";
  function draw(width,height,force=false) {
    const w=Math.max(170,Math.round(width)),h=Math.max(80,Math.round(height));
    const size=w+"x"+h;
    if(!force && size===lastSize)return;
    lastSize=size;
    const plot=svgSeries(model,onDate,w,h);
    if(plot)chartInspect(wrap,plot.svg,plot.targets);
    return plot;
  }
  const observer=typeof ResizeObserver==="function" ? new ResizeObserver(([entry])=>{
    if(entry.contentRect.width && entry.contentRect.height)draw(entry.contentRect.width,entry.contentRect.height);
  }) : null;
  const render=()=>{
    const expanded=figure.querySelector(".weather-ask-chart-details")?.open;
    model=displayAskChartUnits(original);
    const header=node("figcaption","",model.title);
    const keepTable=model.kind==="table";
    const bounds=wrap.getBoundingClientRect();
    const plot=keepTable ? null : draw(bounds.width||520,bounds.height||182,true);
    figure.replaceChildren(header);
    if(model.note)figure.append(node("small","weather-ask-chart-note",model.note));
    if(keepTable){figure.append(chartTable(model,onDate));return;}
    if(plot){
      const legend=node("div","weather-ask-chart-legend");
      (model.kind==="pie" ? model.labels.map(name=>({name,unit:""})) : model.series).forEach((s,i)=>{
        const item=node("span","",s.name+(s.unit ? " · "+s.unit : ""));
        item.style.setProperty("--series-color",color(i));legend.append(item);
      });
      figure.append(wrap);
      observer?.observe(wrap);
      figure.append(legend);
    } else figure.append(node("p","weather-ask-chart-note","No comparable data to plot."));
    const data=node("details","weather-ask-chart-details");
    data.open=Boolean(expanded);
    data.append(node("summary","","Show data"),chartTable(model,onDate));
    figure.append(data);
  };
  render();
  chartRefreshers.set(figure,render);
  return figure;
}

/** In the local research loop, plot the validated numeric tool evidence, not numbers from model prose. */
export function chartsFromWeatherEvidence(question,tiles) {
  if(typeof question!=="string" || !Array.isArray(tiles) ||
    !/\b(?:chart|plot|graph|bar chart|heat\s?map|histogram|scatter|box\s?plot|table)\b/i.test(question) &&
    !(/\b(?:per|by|for each) (?:calendar )?months?\b/i.test(question) && tiles.some(row=>row?.monthly)))return [];
  const kind=/\bheat\s?map\b/i.test(question) ? "heatmap" : /\bhistogram\b/i.test(question) ? "histogram" :
    /\bbox\s?plot\b/i.test(question) ? "box" : /\bscatter\b/i.test(question) ? "scatter" :
    /\bpies?\b/i.test(question) ? "pie" : /\btable\b/i.test(question) ? "table" : /\barea\b/i.test(question) ? "area" :
    /\bline\b/i.test(question) ? "line" : "bar";
  const monthly=new Map();
  for(const row of tiles.slice(0,24)) {
    const series=row?.monthly;
    if(!Array.isArray(series?.values) || series.values.length!==12 || !Array.isArray(series.labels))continue;
    // Combine series with the same units, but keep distinctly named places visible.
    const unit=safeText(series.unit,20);
    const group=monthly.get(unit)??[];
    group.push({...series,label:[safeText(series.label,64),safeText(row.location,30)].filter(Boolean).join(" · ")});
    monthly.set(unit,group);
  }
  if(monthly.size) return [...monthly].slice(0,4).flatMap(([unit,group])=>{
    const chart=validateAskChart({kind:kind==="bar" && !/\bbar\b/i.test(question) ? "line" : kind,
      title:"Weather by month of year",labels:group[0].labels,series:group.slice(0,8).map(row=>({
        name:row.label,unit,values:row.values
      })),note:[...new Set(group.map(row=>row.note))].join(" · ").slice(0,220)});
    return chart ? [chart] : [];
  });
  const groups=new Map();
  for(const row of tiles.slice(0,24)){
    if(!row || !number(row.rawValue))continue;
    const unit=row.unit==="day" ? "days" : safeText(row.unit,20);
    const title=safeText(row.label,70) || "Weather reading";
    const group=groups.get(unit)??[];
    group.push({...row,unit,title});groups.set(unit,group);
  }
  return [...groups].slice(0,4).flatMap(([unit,group])=>{
    if(group.length<2 && kind!=="table")return [];
    const commonLocation=group.every(x=>x.location===group[0].location) ? group[0].location : undefined;
    const raw={title:unit ? "Weather results · "+unit : "Weather results",kind,
      labels:group.map(row=>[row.title,group.every(x=>x.title===row.title && x.location===row.location) ? row.date ?? row.from : !commonLocation ? row.location : ""]
        .filter(Boolean).join(" · ")),
      series:[{name:"Weather readings",unit,values:group.map(x=>x.rawValue)}],
      dates:group.map(row=>date(row.date)?row.date:null),
      note:[...new Set(group.map(x=>safeText(x.source,60)).filter(Boolean))].join(" · ")};
    const chart=validateAskChart(raw);
    return chart ? [chart] : [];
  });
}
