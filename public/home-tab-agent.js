// A browser-tab pairing is in memory, view-only, and never handed to another tab.
import { profileFetch } from "./household.js";

export function mountTabAgent({button,stop,dialog,applyView}) {
  const start=dialog.querySelector("[data-tab-agent-start]");
  const copy=dialog.querySelector("[data-tab-agent-copy]");
  const close=dialog.querySelector("[data-tab-agent-close]");
  const credentials=dialog.querySelector("[data-tab-agent-credentials]");
  const info=dialog.querySelector("[data-tab-agent-status]");
  let session=null,stream,last=0,pending;
  function post(route,body,key,keepalive=false) {
    return profileFetch("./"+route,{method:"POST",keepalive,headers:{"Content-Type":"application/json","X-Regardless-Local":"1",
      ...(key ? {"X-Regardless-Board-Key":key} : {})},body:JSON.stringify(body)});
  }
  function end(message,notify=true) {
    const old=session;
    session=null;last=0;
    stream?.abort();pending?.abort();
    credentials.textContent="";credentials.hidden=true;copy.hidden=true;
    stop.hidden=true;start.hidden=false;
    info.textContent=message;
    if(old && notify) void post("agentBoardEnd",{id:old.id},old.viewerToken,true).catch(()=>{});
  }
  function receive(snapshot,active) {
    if(active!==session || snapshot?.id!==active.id || !Number.isSafeInteger(snapshot.version) || snapshot.version<=last ||
      !snapshot.browserView || Date.parse(active.expiresAt)<=Date.now()) return;
    last=snapshot.version;
    pending?.abort();
    const controller=new AbortController();
    pending=controller;
    void Promise.resolve().then(()=>applyView(snapshot.browserView,controller.signal)).then(()=>{
      if(!controller.signal.aborted) info.textContent="Agent changed the weather view.";
    }).catch(error=>{
      if(!controller.signal.aborted) info.textContent=error instanceof Error ? error.message : "Could not open the weather view.";
    });
  }
  async function watch(active) {
    const ctrl=new AbortController();
    stream=ctrl;
    try {
      const res=await fetch("./agentBoardStream/"+encodeURIComponent(active.id),{signal:ctrl.signal,headers:{
        "X-Regardless-Board-Key":active.viewerToken,Accept:"text/event-stream"}});
      if(!res.ok || !res.body) throw Error("Couldn’t connect this tab.");
      const reader=res.body.getReader(),decoder=new TextDecoder();
      let buffer="";
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        buffer+=decoder.decode(value,{stream:true});
        if(buffer.length>42_000)throw Error("The tab connection sent an invalid update.");
        let boundary;
        while((boundary=buffer.indexOf("\n\n"))>=0){
          const line=buffer.slice(0,boundary);
          buffer=buffer.slice(boundary+2);
          if(line.startsWith("data: ")) receive(JSON.parse(line.slice(6)),active);
        }
      }
      if(active===session) end("This tab pairing ended.");
    } catch {
      if(!ctrl.signal.aborted && active===session) end("Tab disconnected. Pair it again to resume.");
    }
  }
  button.onclick=()=>{ if(!dialog.open) dialog.showModal(); };
  close.onclick=()=>dialog.close();
  stop.onclick=()=>{end("Agent disconnected."); if(dialog.open) dialog.close(); };
  start.onclick=async()=>{
    if(session || start.disabled) return;
    start.disabled=true;
    try {
      const response=await post("agentBoardStart",{purpose:"weather-view"});
      const data=await response.json();
      if(!response.ok || !data?.id || !data?.viewerToken || !data?.agentToken) throw Error(data?.error || "Couldn’t pair this tab.");
      session=data;
      credentials.textContent=JSON.stringify({
        "X-Regardless-Board-ID":data.id,
        "X-Regardless-Board-Key":data.agentToken,
      },null,2);
      credentials.hidden=false;copy.hidden=false;stop.hidden=false;start.hidden=true;
      info.textContent="Use these temporary headers with your agent’s existing gateway credentials. They expire in 15 minutes.";
      void watch(data);
    } catch(error){ info.textContent=error.message; }
    finally {start.disabled=false;}
  };
  copy.onclick=async()=>{
    try { await navigator.clipboard.writeText(credentials.textContent);info.textContent="Pairing headers copied. Paste them into the agent client’s connection settings."; }
    catch { info.textContent="Select and copy the pairing headers above."; }
  };
  addEventListener("pagehide",()=>end("",true));
}
