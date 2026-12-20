/** Coach marks for the live daily forecast. Missing examples never change the data. */
const SEEN_KEY = "regardless.forecast-coach.seen.v1";
const DAY = 86_400_000;
const NS = "http://www.w3.org/2000/svg";
const ink = "#ffd6a4";
const steps = [
  { key: "latest", title: "Latest forecast", copy: "The bright diagonal shows the days ahead." },
  { key: "yesterday", issueAge: 1, title: "Forecasts made yesterday", copy: "One diagonal below the latest forecast." },
  { key: "two-days-ago", issueAge: 2, title: "Forecasts made two days ago", copy: "Two diagonals below the latest forecast." },
  { key: "actual", title: "Actual readings", copy: "← Browse older readings and forecasts. Tap a reading to see its source." },
  { key: "now", title: "Now", copy: "Today’s weather so far." },
  { key: "one-day-out", leadDays: 1, title: "1 day out", copy: "Each forecast was made one day before the date it’s for." },
  { key: "two-days-out", leadDays: 2, title: "2 days out", copy: "Each forecast was made two days before the date it’s for." },
  { key: "horizontal", title: "Horizontal lines: forecast volatility", copy: "Same date, changed forecast. Red: warmer. Blue: colder. Split: highs and lows moved differently." },
  { key: "vertical", title: "Vertical lines: abrupt weather changes", copy: "From one date to the next: warmer in red, colder in blue. Rain, snow, and wind can also jump." },
  { key: "fields", title: "Blobs link similar weather", copy: "Touches the bright diagonal? Still in the forecast." },
  { key: "island", title: "A faded island: forecast dropped", copy: "It was predicted, then dropped. Missing data alone doesn’t count." },
  { key: "later", title: "Storm pushed back", copy: "Rightward arrow: later arrival. A thicker tip signals strengthening; a thinner tip signals weakening." },
  { key: "earlier", title: "Storm moved up", copy: "Leftward arrow: earlier arrival." },
  { key: "blank", title: "No forecast issued yet", copy: "The scene shows the latest forecast." },
];

export function coachIssueAge(date, today, lead) {
  if (!Number.isInteger(lead) || lead < 1) return null;
  const elapsed = (Date.parse(date) - Date.parse(today)) / DAY;
  return Number.isFinite(elapsed) ? lead - Math.round(elapsed) : null;
}
const span = (x, y, w, h) => ({ x, y, w, h });
const clamp = (n, a, b) => Math.min(Math.max(a, b), Math.max(a, n));
function domBox(el) {
  const r = el.getBoundingClientRect();
  return span(r.left, r.top, r.width, r.height);
}
function overlap(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x+a.w, b.x+b.w)-x, h = Math.min(a.y+a.h, b.y+b.h)-y;
  return w > 0 && h > 0 ? span(x,y,w,h) : null;
}
function bounds(boxes) {
  const x = Math.min(...boxes.map(r => r.x)), y = Math.min(...boxes.map(r => r.y));
  return span(x, y, Math.max(...boxes.map(r => r.x+r.w))-x, Math.max(...boxes.map(r => r.y+r.h))-y);
}
const expanded = (b, n) => span(b.x-n,b.y-n,b.w+2*n,b.h+2*n);
function svgEl(drawing, tag, attributes = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k,v] of Object.entries(attributes)) el.setAttribute(k,v);
  drawing.append(el);
  return el;
}
function outline(drawing, b, ellipse = false, inset = 0) {
  const o = expanded(b, inset);
  const attrs = ellipse ? { cx:o.x+o.w/2, cy:o.y+o.h/2, rx:o.w/2, ry:o.h/2 } :
    { x:o.x,y:o.y,width:o.w,height:o.h,rx:Math.min(10,o.h*.3) };
  return svgEl(drawing, ellipse?"ellipse":"rect", {...attrs,class:"coach-outline"});
}
function textAt(drawing, x, y, copy) {
  const t = svgEl(drawing,"text",{x,y,class:"coach-label"});
  t.textContent = copy;
}
const center = b => [b.x+b.w/2,b.y+b.h/2];

function visibleIn(el, rail) {
  const r = domBox(el);
  const left = Math.max(rail.x,r.x), right = Math.min(rail.x+rail.w,r.x+r.w);
  if (right-left < Math.min(r.w,12) * .85 || r.w <= 0 || r.h <= 0) return null;
  return span(left,r.y,right-left,r.h);
}
function findFocus(step, grid, track) {
  const rail = domBox(track);
  const surface = grid.firstElementChild;
  const today = surface?.dataset.gridToday;
  const cells = [...grid.querySelectorAll("[data-grid-lead]")];
  const group = list => list.map(e => visibleIn(e, rail)).filter(Boolean);
  const row = lead => group(cells.filter(e => Number(e.dataset.gridLead) === lead));
  const choose = selector => {
    const elements = [...grid.querySelectorAll(selector)];
    const fits = elements.map(e => visibleIn(e, rail)).filter(b => b && b.h > 2 && b.w > 2);
    const onscreen = fits.find(b => b.y >= 0 && b.y+b.h <= window.innerHeight);
    return onscreen || fits[0];
  };
  if (step.issueAge) {
    const boxes = group(cells.filter(e => e.dataset.gridReading === "forecast" &&
      coachIssueAge(e.dataset.forecastColumn, today, Number(e.dataset.gridLead)) === step.issueAge)).slice(0,5);
    return boxes.length ? { boxes, diagonal:true } : null;
  }
  if (step.leadDays) {
    const b = row(step.leadDays);
    return b.length ? { boxes:[bounds(b)], tags:[step.leadDays+"d"] } : null;
  }
  switch (step.key) {
    case "actual": {
      const b = group(cells.filter(e => e.dataset.gridLead === "0" && e.dataset.gridReading &&
        e.dataset.forecastColumn < today));
      return b.length ? { boxes:[bounds(b)] } : null;
    }
    case "now": {
      const b = group(cells.filter(e => e.dataset.gridLead === "0" && e.dataset.forecastColumn === today));
      return b.length ? { boxes:[b[0]], tags:["Now"] } : null;
    }
    case "latest": {
      const b = group(cells.filter(e => e.hasAttribute("data-grid-latest"))).slice(0,5);
      return b.length >= 2 ? { boxes:b, diagonal:true } : null;
    }
    case "vertical":
    case "horizontal": {
      const b = choose('[data-weather-wall="'+step.key+'"]');
      return b ? { boxes:[expanded(b,6)] } : null;
    }
    case "fields": {
      const b = choose('.revision-storm-fields [data-weather-field]');
      return b ? { boxes:[b], ellipses:true } : null;
    }
    case "island": {
      const b = choose('[data-field-role="void"]');
      return b ? { boxes:[b], ellipses:true } : null;
    }
    case "later":
    case "earlier": {
      const b = choose('[data-storm-shift="'+step.key+'"]');
      return b ? { boxes:[expanded(b,12)], ellipses:true } : null;
    }
    case "blank": {
      const bands = new Map();
      for (const b of group([...grid.querySelectorAll("[data-grid-unissued]")])) {
        const y = Math.round(b.y);
        if (!bands.has(y)) bands.set(y, []);
        bands.get(y).push(b);
      }
      const boxes = [...bands.values()].map(bounds).sort((a,b)=>a.y-b.y);
      return boxes.length ? { boxes, staircase:true } : null;
    }
    default: return null;
  }
}

function overlayExample(drawing, b, { key, issueAge, leadDays }) {
  svgEl(drawing,"rect",{x:b.x,y:b.y,width:b.w,height:b.h,rx:12,fill:"#173148","fill-opacity":.96,stroke:"#89b2d28c"});
  textAt(drawing,b.x+b.w/2,b.y+14,"Example");
  const tileW = (b.w-28)/5, tileH=(b.h-37)/4, x0=b.x+14,y0=b.y+25;
  const cell = (ix,iy) => span(x0+ix*tileW+2,y0+iy*tileH+2,tileW-4,tileH-4);
  for(let y=0;y<4;y++) for(let x=0;x<5;x++) {
    const r=cell(x,y);
    svgEl(drawing,"rect",{x:r.x,y:r.y,width:r.w,height:r.h,rx:3,fill:"#5780a4","fill-opacity":.3});
  }
  const pill=(x,y,w,keyLabel)=>{
    const r=cell(x,y);
    const p=span(r.x,r.y,r.w+(w-1)*tileW,r.h);
    outline(drawing,p);
    if(keyLabel) textAt(drawing,p.x+p.w/2,p.y+p.h/2,keyLabel);
  };
  if(key==="actual") {
    pill(0,0,3,"Past weather");
  } else if(key==="now") {
    pill(3,0,1,"Now");
  } else if(leadDays) {
    pill(0,leadDays,5,leadDays===1?"1 day out":"2 days out");
  } else if(key==="latest"||issueAge) {
    const start = issueAge ?? 0;
    for(let n=0;n<4-start;n++) pill(n+1,n+start,1);
  } else if(key==="vertical"||key==="horizontal") {
    for (const [ix,iy,color] of [[2,1,"#f7b78e"],[3,2,"#a9e6ff"]]) {
      const r=cell(ix,iy);
      const d= key==="vertical" ? `M ${r.x-2} ${r.y-2} v ${tileH}` : `M ${r.x-2} ${r.y-2} h ${tileW}`;
      svgEl(drawing,"path",{d,stroke:color,"stroke-width":3,"stroke-linecap":"round"});
    }
  } else if(key==="fields"||key==="island") {
    const ellipse=(cx,cy,rx,ry,opacity)=>svgEl(drawing,"ellipse",{cx,cy,rx,ry,fill:"#94dabb",opacity});
    ellipse(x0+tileW*2.55,y0+tileH*(key==="island"?2.55:1.85),tileW*(key==="island"?.55:1.39),tileH*.66,key==="island"?.29:.67);
    textAt(drawing,x0+tileW*2.5,y0+tileH*(key==="island"?.9:3.25),key==="island"?"Newer forecasts: dry":"Same weather pattern");
  } else if(key==="blank") {
    for (const [x,y] of [[3,0],[4,0],[4,1]]) pill(x,y,1);
    textAt(drawing,x0+tileW*2.2,y0+tileH*2.9,"Not issued yet");
  } else {
    const later=key==="later";
    const [sx,sy]=center(cell(later?1:3,2)),[ex,ey]=center(cell(later?3:1,1));
    svgEl(drawing,"path",{d:`M${sx} ${sy} L${ex} ${ey}`,stroke:"#b3eee8","stroke-width":3,"stroke-linecap":"round","marker-end":"url(#coach-arrow)"});
    svgEl(drawing,"circle",{cx:sx,cy:sy,r:5,fill:"#173148",stroke:"#b3eee8","stroke-width":2});
    textAt(drawing,sx,sy+16,"Earlier forecast");
    textAt(drawing,ex,ey-13,"Later forecast");
  }
}

export function mountForecastCoach({ root, track, grid, prepare, returnFocus }) {
  const drawing = root.querySelector("svg"), card = root.querySelector(".forecast-coach-card");
  const title = root.querySelector("[data-coach-title]"), copy = root.querySelector("[data-coach-copy]");
  const progress = root.querySelector("[data-coach-progress]"), example = root.querySelector("[data-coach-example]");
  const prev = root.querySelector("[data-coach-prev]"), next = root.querySelector("[data-coach-next]"), close = root.querySelector("[data-coach-close]");
  const scroller = track.closest(".home-scroll");
  const earlier = root.querySelector(".forecast-coach-earlier");
  const olderDate = track.closest(".home-day-slider")?.querySelector("#home-week-older");
  earlier?.addEventListener("click", () => {
    olderDate?.click();
    queue();
  });
  let index=0, restore, frame=0, startScroll=0, revealed=false;
  const watcher = new MutationObserver(() => queue());
  const resize = new ResizeObserver(() => queue());

  function layout() {
    if (root.hidden) return;
    const w=window.innerWidth,h=window.innerHeight,viewport=span(1,1,w-2,h-2);
    const step=steps[index];
    const target=findFocus(step,grid,track);
    const raw=target?.boxes.length ? bounds(target.boxes) : domBox(grid);
    // Only move vertically when the live target is out of view. The date strip
    // stays at the position the person chose and remains swipeable.
    if (!revealed && scroller && (raw.y > h*.78 || (target && raw.y+raw.h < h*.14))) {
      const old=scroller.scrollTop;
      scroller.scrollTop += raw.y - h*.31;
      revealed=true;
      if (scroller.scrollTop !== old) { queue(); return; }
    }
    const visible = target?.boxes.map(b=>overlap(b,viewport)).filter(Boolean);
    const sampled = !visible?.length;
    const exampleW=Math.min(276,w-28), exampleH=Math.min(152,h*.36);
    const focal = sampled
      ? span((w-exampleW)/2,clamp(raw.y,12,Math.max(12,h-exampleH-card.offsetHeight-22)),exampleW,exampleH)
      : bounds(visible);
    if (example.hidden === sampled) example.hidden=!sampled;
    const ch=card.offsetHeight,cw=card.offsetWidth;
    const pad=9;
    const below=focal.y+focal.h+10, above=focal.y-ch-10;
    const top=below+ch <= h-pad ? below : above >= pad ? above :
      focal.y+focal.h/2 < h/2 ? h-ch-pad : pad;
    const left=clamp(focal.x+focal.w/2-cw/2,pad,w-cw-pad);
    const button = returnFocus?.getBoundingClientRect();
    const floor = button && left+cw > button.left-6 && h-ch-pad >= button.bottom+6 ? button.bottom+6 : pad;
    card.style.top=Math.round(clamp(top,floor,h-ch-pad))+"px";
    card.style.left=Math.round(left)+"px";
    if (earlier) {
      earlier.hidden = !olderDate || olderDate.disabled || !(step.key === "actual" || step.issueAge);
      if (!earlier.hidden) {
        const anchor = visible?.reduce((a,b) => a.x <= b.x ? a : b, focal) ?? focal;
        const roomOnLeft = anchor.x >= earlier.offsetWidth + 12;
        const x = roomOnLeft ? anchor.x - earlier.offsetWidth - 6 : Math.max(6, anchor.x);
        const y = roomOnLeft ? anchor.y + (anchor.h - earlier.offsetHeight)/2 : anchor.y - earlier.offsetHeight - 5;
        earlier.style.left = Math.round(clamp(x, 6, w-earlier.offsetWidth-6)) + "px";
        earlier.style.top = Math.round(clamp(y, 6, h-earlier.offsetHeight-6)) + "px";
      }
    }
    drawing.setAttribute("viewBox",`0 0 ${w} ${h}`);
    drawing.replaceChildren();
    const defs=svgEl(drawing,"defs");
    const mask=svgEl(defs,"mask",{id:"coach-cutout"});
    svgEl(mask,"rect",{x:0,y:0,width:w,height:h,fill:"white"});
    for (const b of sampled?[focal]:visible) {
      const o=expanded(b,3);
      if (target?.ellipses && !sampled) svgEl(mask,"ellipse",{cx:o.x+o.w/2,cy:o.y+o.h/2,rx:o.w*.56,ry:o.h*.56,fill:"black"});
      else svgEl(mask,"rect",{x:o.x,y:o.y,width:o.w,height:o.h,rx:8,fill:"black"});
    }
    svgEl(drawing,"rect",{x:0,y:0,width:w,height:h,fill:"#07111c","fill-opacity":.66,mask:"url(#coach-cutout)"});
    const marker=svgEl(defs,"marker",{id:"coach-arrow",viewBox:"0 0 10 10",refX:8,refY:5,orient:"auto",markerWidth:4,markerHeight:4});
    svgEl(marker,"path",{d:"M0 0L10 5L0 10Z",fill:"#b3eee8"});
    if (sampled) overlayExample(drawing,focal,step);
    else {
      const guides=target.lines ?? (target.diagonal ? [visible] : []);
      for (const [i,line] of guides.entries()) {
        if (line.length < 2) continue;
        svgEl(drawing,"polyline",{points:line.map(center).map(p=>p.join(",")).join(" "),fill:"none",
          stroke:ink,"stroke-width":2,"stroke-dasharray":i? "2 5":"6 5","stroke-opacity":.77});
      }
      for (const [i,b] of visible.entries()) {
        if (!target.staircase) outline(drawing,b,target.ellipses,1);
        if (target.tags?.[i] && !target.lines) {
          const edge = b.x+b.w;
          if (step.leadDays && edge+27<w)
            textAt(drawing,edge+17,b.y+b.h/2,target.tags[i]);
          else textAt(drawing,Math.min(b.x+b.w/2,b.x+86),b.y+7,target.tags[i]);
        }
      }
      if (target.staircase) {
        const first=visible[0], last=visible.at(-1);
        const rise=visible.map((b,i)=>`V${b.y+b.h}`+(i+1<visible.length?`H${visible[i+1].x}`:"")).join("");
        svgEl(drawing,"path",{d:`M${first.x} ${first.y}${rise}H${last.x+last.w}V${first.y}Z`,class:"coach-outline"});
      }
      for(const [i,line] of (target.lines??[]).entries()) {
        const r=line[0];
        if(r && target.tags[i]) textAt(drawing,r.x+r.w*.52,clamp(r.y+9,9,h-9),target.tags[i]);
      }
    }
  }
  function queue() {
    if (!root.hidden && !frame) frame=requestAnimationFrame(() => { frame=0; layout(); });
  }
  function show(i) {
    index=clamp(i,0,steps.length-1);
    const step=steps[index];
    root.dataset.coachStep=step.key;
    title.textContent=step.title;
    copy.textContent=step.copy;
    progress.textContent=(index+1)+" / "+steps.length;
    prev.disabled=index===0;
    const done=index===steps.length-1;
    next.setAttribute("aria-label",done?"Finish tutorial":"Next step");
    next.querySelector("path").setAttribute("d",done?"m5 12 4 4 10-10":"m10 6 6 6-6 6");
    revealed=false;
    queue();
  }
  function end() {
    if(root.hidden) return;
    root.hidden=true;
    returnFocus?.setAttribute("aria-expanded", "false");
    document.body.classList.remove("forecast-coaching");
    watcher.disconnect();resize.disconnect();
    if(frame) cancelAnimationFrame(frame);frame=0;
    restore?.();restore=undefined;
    if(scroller) scroller.scrollTop=startScroll;
    returnFocus?.focus({preventScroll:true});
  }
  close.addEventListener("click",end);
  prev.addEventListener("click",()=>{ if(index===1){show(0);next.focus({preventScroll:true});}else show(index-1); });
  next.addEventListener("click",()=>{ if(index+1===steps.length) end(); else show(index+1); });
  window.addEventListener("scroll",queue,{capture:true,passive:true});
  window.addEventListener("resize",queue,{passive:true});
  document.addEventListener("keydown",event=>{
    if(root.hidden) return;
    if(event.key==="Escape"){event.preventDefault();event.stopImmediatePropagation();end();}
    else if(root.contains(event.target) && event.key==="ArrowLeft"){event.preventDefault();show(index-1);}
    else if(root.contains(event.target) && event.key==="ArrowRight"){event.preventDefault();if(index+1===steps.length)end();else show(index+1);}
  },true);
  function open() {
    if(!root.hidden) return;
    startScroll=scroller?.scrollTop??0;
    restore=prepare?.();
    root.hidden=false;
    returnFocus?.setAttribute("aria-expanded", "true");
    try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* The manual tour still works. */ }
    document.body.classList.add("forecast-coaching");
    watcher.observe(grid,{childList:true,subtree:true});
    resize.observe(track);
    show(0);
    next.focus({preventScroll:true});
  }
  return {
    open,
    close:end,
    openFirstVisit() {
      // Without browser storage, don't interrupt the person on every reload.
      try {
        if (localStorage.getItem(SEEN_KEY) !== null) return;
        localStorage.setItem(SEEN_KEY, "1");
      } catch { return; }
      open();
    },
  };
}
