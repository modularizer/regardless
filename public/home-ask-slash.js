// The finite Ask shortcuts and the editable families of exact weather paths.
export const askSlashCommands = [
  {name:"access", description:"Issue a one-time code or revoke a remote password", action:"access"},
  {name:"connect", description:"Create or revoke an agent credential", action:"connect"},
  {name:"pair", description:"Pair this weather tab with an agent", action:"pair"},
  {name:"model", description:"Choose the Ask model", action:"model"},
  {name:"clear", description:"Save this chat and return home", action:"clear"},
  {name:"home", description:"Return to today’s weather without clearing the chat", action:"app", command:"home"},
  {name:"knots", description:"Open the knot library", action:"app", command:"knots"},
  {name:"calendar", description:"Open upcoming events", action:"app", command:"calendar"},
  {name:"guide", description:"Open the forecast-grid walkthrough", action:"app", command:"guide"},
  {name:"forecast", description:"Show the regular weather grid", path:"forecast grid"},
  {name:"today", description:"Open today’s weather details", path:"/today/day-overview"},
  {name:"tomorrow", description:"Open tomorrow’s weather details", path:"/tomorrow/day-overview"},
  {name:"history", description:"Show forecasts and revisions", path:"forecast history today"},
  {name:"hourly", description:"Show an hourly forecast", path:"/today/hourly"},
  {name:"surf", description:"Open the nearest coastal beach’s Surf grid", action:"surf"},
  {name:"waves", description:"Show the offshore wave forecast", path:"/today/waves"},
  {name:"sunrise", description:"Show today’s sunrise", path:"/today/sunrise"},
  {name:"sunset", description:"Show today’s sunset", path:"/today/sunset"},
  {name:"first-light", description:"Show when morning twilight begins", path:"/today/first-light"},
  {name:"last-light", description:"Show when evening twilight ends", path:"/today/last-light"},
  {name:"moonrise", description:"Show today’s moonrise", path:"/today/moonrise"},
  {name:"moonset", description:"Show today’s moonset", path:"/today/moonset"},
  {name:"night-sky", description:"Open tonight’s sky and moon phase", path:"/today/night-sky"},
  {name:"last-snow", description:"Find the last recorded snowfall", path:"/last-snow"},
  {name:"stats", description:"Edit an example weather statistics query", example:"/stats/sum/snow/in/past/last-year"},
  {name:"revisions", description:"Edit an example forecast-change query", example:"/revisions/high/gt/15/f"},
  {name:"in", description:"Edit an example for a named location", example:"/in/bend/oregon/tomorrow/day-overview"},
  {name:"rain", description:"Edit an example historical rain query", example:"/rain/gt/1/in/past"},
  {name:"snow", description:"Edit an example historical snow query", example:"/snow/gt/6/in/past"},
  {name:"help", description:"Show all Ask commands", action:"help"},
];
export function askSlashCommand(text) {
  const match=/^\/([a-z][a-z-]*)(?:\s+([a-z][a-z0-9_-]{0,47}))?$/i.exec(text.trim());
  if(!match)return null;
  const command=askSlashCommands.find(x=>x.name===match[1].toLowerCase());
  if(!command || (match[2] && command.action!=="connect"))return null;
  return {...command,...(match[2] ? {argument:match[2].toLowerCase()} : {})};
}
export function slashMatches(text) {
  const title=/^\/([a-z-]*)$/i.exec(text.trimStart());
  if(!title)return null;
  const query=title[1].toLowerCase();
  return askSlashCommands.filter(entry=>entry.name.startsWith(query));
}

export function mountAskSlash(input,wrapper,choose) {
  const popup=document.createElement("div");
  popup.className="home-ask-slash";popup.hidden=true;
  const title=document.createElement("p");title.textContent="Ask commands";
  const list=document.createElement("div");list.id="home-ask-slash-options";list.setAttribute("role","listbox");
  list.setAttribute("aria-label","Ask slash commands");
  const empty=document.createElement("p");empty.textContent="No matching shortcut. You can still enter an exact weather path.";
  empty.className="home-ask-slash-empty";
  popup.append(title,list,empty);wrapper.append(popup);
  let options=[],active=-1;
  function hide(){
    popup.hidden=true;
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-controls");
  }
  function mark(next){
    active=next;
    for(const [i,option] of [...list.children].entries()){
      option.setAttribute("aria-selected",String(i===active));
      if(i===active){
        input.setAttribute("aria-activedescendant",option.id);
        option.scrollIntoView({block:"nearest"});
      }
    }
  }
  function sync(force=false){
    const matches=slashMatches(input.value);
    if(!matches || (!force && document.activeElement!==input)){hide();return;}
    options=matches;active=-1;
    popup.hidden=false;input.setAttribute("aria-controls",list.id);input.removeAttribute("aria-activedescendant");
    list.replaceChildren(...matches.map((entry,i)=>{
      const button=document.createElement("button");button.type="button";button.tabIndex=-1;button.id=list.id+"-"+i;
      button.setAttribute("role","option");button.setAttribute("aria-selected","false");
      const name=document.createElement("code");name.textContent="/"+entry.name;
      const detail=document.createElement("span");detail.textContent=entry.description;
      button.append(name,detail);
      button.addEventListener("pointerdown",event=>event.preventDefault());
      button.onclick=()=>{hide();choose(entry);};
      return button;
    }));
    empty.hidden=matches.length!==0;
  }
  input.setAttribute("aria-autocomplete","list");
  input.addEventListener("input",()=>sync());
  input.addEventListener("focus",()=>sync());
  input.addEventListener("blur",hide);
  return {hide,sync,onKey(event){
    if(popup.hidden || event.isComposing)return false;
    if(event.key==="Escape"){hide();return true;}
    if(options.length && ["ArrowDown","ArrowUp"].includes(event.key)){
      mark(active<0 ? (event.key==="ArrowDown" ? 0 : options.length-1) :
        (active+(event.key==="ArrowDown" ? 1 : -1)+options.length)%options.length);
      return true;
    }
    if(event.key==="Enter" && !event.shiftKey && active>=0){
      const entry=options[active];hide();choose(entry);return true;
    }
    return false;
  }};
}
