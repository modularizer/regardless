/** Share vertical space without changing the forecast's date columns or row count. */
export function fitWeatherSurfaces({ overflow, grid, hero, gridMin, heroMin }) {
  const gridRoom=Math.max(0,grid-gridMin);
  const heroRoom=Math.max(0,hero-heroMin);
  let cutGrid=Math.min(gridRoom,Math.ceil(Math.max(0,overflow)*.58));
  let cutHero=Math.min(heroRoom,Math.max(0,overflow-cutGrid));
  cutGrid+=Math.min(gridRoom-cutGrid,Math.max(0,overflow-cutGrid-cutHero));
  cutHero+=Math.min(heroRoom-cutHero,Math.max(0,overflow-cutGrid-cutHero));
  return {grid:Math.floor(grid-cutGrid),hero:Math.floor(hero-cutHero),left:Math.max(0,overflow-cutGrid-cutHero)};
}

const visible = el => el && (el.getClientRects().length > 0 ||
  getComputedStyle(el).display==="contents" && [...el.children].some(child=>child.getClientRects().length>0));

export function fitHomeWeatherCard(card, scroll) {
  if (!card || !scroll) return;
  const week=card.querySelector("#home-week");
  const summary=card.querySelector("#home-now");
  const buttonRow=document.createElement("div");
  buttonRow.className="home-card-fit-switch";
  buttonRow.setAttribute("role","group");
  buttonRow.setAttribute("aria-label","Weather card view");
  buttonRow.hidden=true;
  let splitChoice="answer", chosePane=false, scheduled=false, overflowDetails=null;
  for(const [key,label] of [["answer","Overview"],["forecast","Forecast"]]) {
    const button=document.createElement("button");
    button.type="button";
    button.dataset.cardPane=key;
    button.textContent=label;
    button.onclick=()=>{
      splitChoice=key;
      chosePane=true;
      layout();
    };
    buttonRow.append(button);
  }
  card.insertBefore(buttonRow,card.querySelector("#home-weather-search"));

  function layout() {
    scheduled=false;
    if(overflowDetails?.element.matches(":popover-open")) return;
    if(overflowDetails) {
      overflowDetails.element.removeAttribute("popover");
      overflowDetails.element.classList.remove("home-card-fit-extra");
      overflowDetails.button.hidden=true;
    }
    delete card.dataset.fitPane;
    delete card.dataset.fitRows;
    card.classList.remove("home-card-compact");
    card.style.removeProperty("--fit-history-height");
    card.style.removeProperty("--fit-hero-height");
    card.style.removeProperty("--fit-card-room");
    buttonRow.hidden=true;
    if(!visible(card) || card.dataset.homeMode==="knots" || document.body.classList.contains("home-knots-open")) return;

    const activeScroll=card.closest("[data-ask-messages]") ?? scroll;
    const viewport=activeScroll.getBoundingClientRect();
    const visual=window.visualViewport;
    // The scroll area excludes the masthead and the live mobile composer.
    const bottom=Math.min(viewport.bottom,visual ? visual.offsetTop+visual.height : window.innerHeight);
    const top=card.getBoundingClientRect().top + activeScroll.scrollTop;
    const room=Math.floor(bottom-top-8);
    if(room<=0) return;
    card.style.setProperty("--fit-card-room",room+"px");
    const answer=card.querySelector("#home-ask-result:not([hidden]),#home-weather-search:not([hidden])");
    const hero=answer?.querySelector(".weather-ask-sky-hero");
    const plot=answer?.matches("[data-chart-only]") && answer.querySelector(".weather-ask-chart:only-child .weather-ask-chart-plot");
    if(visible(plot)){
      const bounds=plot.getBoundingClientRect();
      const before=bounds.top-card.getBoundingClientRect().top;
      const after=answer.getBoundingClientRect().bottom-bounds.bottom;
      const bottomPadding=parseFloat(getComputedStyle(card).paddingBottom)||0;
      const plotRoom=Math.max(80,Math.floor(room-before-after-bottomPadding-12));
      card.style.setProperty("--fit-plot-room",plotRoom+"px");
    } else card.style.removeProperty("--fit-plot-room");
    const track=()=>[card.querySelector("#home-period-chart"),card.querySelector("#home-forecast-history")].find(visible);
    if(card.getBoundingClientRect().height<=room+1) { splitChoice="answer"; chosePane=false; return; }
    card.classList.add("home-card-compact");
    const extra=answer?.querySelector(".weather-research-detail,.weather-web-sources,.weather-search-matches");
    if(extra && extra.getBoundingClientRect().height>95 && typeof extra.showPopover==="function" &&
      card.getBoundingClientRect().height>room+1) {
      // Keep supplemental lists outside the main screen budget instead of
      // chopping a long result list in half. They open only when requested.
      if(overflowDetails?.element!==extra) {
        const control=document.createElement("button");
        control.type="button";
        control.className="home-card-fit-more";
        control.textContent=extra.matches(".weather-search-matches") ? "Browse matches" :
          extra.matches(".weather-web-sources") ? "Browse sources" : "Read details";
        const id="home-fitted-extra";
        extra.id=id;
        control.setAttribute("popovertarget",id);
        extra.before(control);
        extra.addEventListener("toggle",event=>{ if(event.newState==="closed") schedule(); });
        overflowDetails={element:extra,button:control};
      }
      extra.setAttribute("popover","auto");
      extra.classList.add("home-card-fit-extra");
      overflowDetails.button.hidden=false;
    }

    function allocate(floor) {
      const chart=track();
      const grid=chart?.getBoundingClientRect().height ?? 0;
      const heroHeight=visible(hero) ? hero.getBoundingClientRect().height : 0;
      const frame=chart?.closest("#home-period-view, #home-week");
      const rows=Number(frame && getComputedStyle(frame).getPropertyValue("--history-rows"))||1;
      const awaiting=Number(frame && getComputedStyle(frame).getPropertyValue("--history-awaiting-rows"))||0;
      const overflow=Math.ceil(card.getBoundingClientRect().height-room);
      const zoom = frame?.dataset.historyScale === "day" && !frame.hasAttribute("data-annual-comparison")
        ? Number(frame.dataset.gridZoom) : 3;
      const minimum = Math.max(floor, zoom === 0 ? 58 : zoom === 1 ? 45 : zoom === 2 ? 35 : 0);
      const rowFloor=(rows-awaiting)*minimum+awaiting*Math.min(minimum,13);
      const result=fitWeatherSurfaces({overflow,grid,hero:heroHeight,gridMin:Math.min(grid,rowFloor),
        heroMin:Math.min(heroHeight,104)});
      if(grid && result.grid<grid) card.style.setProperty("--fit-history-height",result.grid+"px");
      if(heroHeight && result.hero<heroHeight) card.style.setProperty("--fit-hero-height",result.hero+"px");
      if(grid && result.grid/rows<35) card.dataset.fitRows=result.grid/rows<25 ? "mini" : "tight";
      return Math.max(result.left,card.getBoundingClientRect().height-room-1);
    }
    const overview = visible(summary?.querySelector(".home-hourly-overview"));
    const left=allocate(overview && !visible(answer) ? 21 : 24);
    if(left>1 && visible(week) && (visible(answer) || visible(summary))) {
      if(!chosePane) splitChoice=visible(answer) || visible(summary?.querySelector(".home-today-graphs")) ? "answer" : "forecast";
      buttonRow.hidden=false;
      buttonRow.children[0].textContent=hero ? "Sky" : visible(answer) ? "Overview" : "Now";
      for(const button of buttonRow.children) button.setAttribute("aria-pressed",String(button.dataset.cardPane===splitChoice));
      card.dataset.fitPane=splitChoice;
      card.style.removeProperty("--fit-history-height");
      card.style.removeProperty("--fit-hero-height");
      delete card.dataset.fitRows;
      allocate(14);
    } else if(left>1) {
      // A standalone forecast in a very short window can use a denser chart
      // without dropping temperatures or inventing space by clipping the card.
      card.style.removeProperty("--fit-history-height");
      card.style.removeProperty("--fit-hero-height");
      delete card.dataset.fitRows;
      allocate(14);
    }
  }

  function schedule() {
    if(!scheduled) {
      scheduled=true;
      requestAnimationFrame(layout);
    }
  }
  const observer=new ResizeObserver(schedule);
  observer.observe(card);
  observer.observe(scroll);
  // Switches can change the chosen children before the outer box changes.
  const state=new MutationObserver(records=>{if(records.some(record=>!buttonRow.contains(record.target) && !record.target.closest?.(".home-card-fit-more"))) schedule();});
  state.observe(card,{subtree:true,childList:true,attributes:true,
    attributeFilter:["hidden","open","data-ask-face","data-home-mode","data-history-scale","data-history-depth","data-history-view","data-grid-zoom"]});
  window.visualViewport?.addEventListener("resize",schedule);
  document.fonts?.ready.then(schedule);
  schedule();
}
