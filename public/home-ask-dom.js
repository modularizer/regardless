// A copied view of the live app belongs to the JavaScript worker, not the
// browser's page realm. All mutations cross this narrow, reversible bridge.
const nonPresentation="dialog,form,input,textarea,select,[contenteditable],[data-private],#home-ask,#home-ask-mobile,#home-calendar,#home-timeline,#home-upcoming";
const stageId="regardless-live-overlay";
const stageSelector="#"+stageId;
const editableTags=new Set(["span","div","p","strong","em","small","section","h2","h3"]);
const properties=new Set(("transform translate rotate scale opacity color backgroundColor borderColor borderWidth borderRadius outlineColor "+
  "outlineWidth outlineOffset textDecorationColor fontSize fontWeight letterSpacing padding margin gap width height maxWidth maxHeight "+
  "filter boxShadow textShadow").split(" "));
const overlayProperties=new Set(["position","top","left","bottom","right","lineHeight","borderStyle"]);
const object=value=>value && typeof value==="object" && !Array.isArray(value);
const finite=(n,min,max)=>typeof n==="number" && Number.isFinite(n) && n>=min && n<=max;
const styleValue=value=>(typeof value==="string" || typeof value==="number") && String(value).length<=160 &&
  /^(?!.*(?:url|var|image|paint|expression|javascript)\s*\()[a-z0-9_().,#%+ -]+$/i.test(String(value));
const cssName=key=>key.replace(/[A-Z]/g,char=>"-"+char.toLowerCase());
const styleObject=(value,onStage=false)=>object(value) && Object.keys(value).length>0 && Object.keys(value).length<=16 &&
  Object.entries(value).every(([key,v])=>(properties.has(key) || onStage && overlayProperties.has(key)) && styleValue(v) &&
    (key!=="position" || ["absolute","relative"].includes(v)));
const colorText=(value,max)=>String(value??"").replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,max);
function inScope(e) {
  if(!e?.isConnected || !e.closest(".home-mast,.home-main,"+stageSelector) || e.closest(nonPresentation) || e.closest("[hidden]"))return false;
  return e.getClientRects().length>0 && getComputedStyle(e).visibility!=="hidden";
}

function workerMain() {
  const pending=new Map();
  let callId=0;
  const rpc=(op,args)=>new Promise(resolve=>{
    const id=++callId;
    pending.set(id,resolve);
    self.postMessage({rpc:true,id,op,args});
  });
  const dom=Object.freeze(Object.fromEntries(["query","inspect","style","text","append","animate","cancel","clearOverlay"].map(name=>[name,(...args)=>rpc(name,args)])));
  self.onmessage=async e=>{
    const m=e.data;
    if(m?.reply && pending.has(m.id)){const done=pending.get(m.id);pending.delete(m.id);done(m.value);return;}
    if(!m?.start)return;
    try {
      const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
      const value=await new AsyncFunction("dom",'"use strict";\n'+m.code)(dom);
      const summary=JSON.stringify(value??null);
      self.postMessage({done:true,value:summary?.length<=2400 ? JSON.parse(summary) : null});
    } catch(error) { self.postMessage({done:true,error:String(error?.message??"Script failed.").slice(0,180)}); }
  };
}
function frameMain(workerSource) {
  self.addEventListener("message",event=>{
    if(event.source!==parent || event.ports.length!==1 || typeof event.data?.code!=="string")return;
    const port=event.ports[0];
    const url=URL.createObjectURL(new Blob([workerSource],{type:"text/javascript"}));
    let worker;
    try { worker=new Worker(url); }
    catch { port.postMessage({done:true,error:"Isolated JavaScript worker unavailable."});URL.revokeObjectURL(url);return; }
    const stop=()=>{worker.terminate();URL.revokeObjectURL(url);};
    const deadline=setTimeout(()=>{stop();port.postMessage({done:true,error:"Script timed out."});},3200);
    worker.onmessage=message=>{
      port.postMessage(message.data);
      if(message.data?.done){clearTimeout(deadline);stop();}
    };
    worker.onerror=()=>{clearTimeout(deadline);stop();port.postMessage({done:true,error:"Script could not run."});};
    port.onmessage=event=>worker.postMessage(event.data);
    worker.postMessage({start:true,code:event.data.code});
  },{once:true});
}

export function createAskDomTools(root=document) {
  const undos=[];
  const animations=new Map();
  const overlayNodes=new Map();
  // Only model-authored decoration goes here. It never owns app controls or focus.
  const stage=root.createElement("div");
  stage.id=stageId;
  stage.setAttribute("aria-hidden","true");
  stage.inert=true;
  stage.style.cssText="position:fixed;inset:0;z-index:2147483646;overflow:hidden;pointer-events:none;contain:strict;user-select:none";
  root.body.append(stage);
  const removeOverlayNode=(element)=>{
    clearTimeout(overlayNodes.get(element));
    overlayNodes.delete(element);
    for(const animation of element.getAnimations({subtree:true}))animation.cancel();
    element.remove();
  };
  function clearOverlay() {
    const count=overlayNodes.size;
    for(const element of overlayNodes.keys())removeOverlayNode(element);
    return count;
  }
  let nextAnimation=0;
  function clear() {
    for(const a of animations.values())a.cancel();
    animations.clear();
    clearOverlay();
    for(const undo of undos.splice(0).reverse())undo();
  }
  async function run(code,signal) {
    if(typeof code!=="string" || !code.trim() || code.length>6000 || signal?.aborted)return {status:"invalid-script",changed:0};
    const handles=new Map(), refs=new WeakMap();
    let modified=0, calls=0, viewportChanges=0;
    const changedCharts=new Set();
    const changed=(element)=>{
      modified++;
      const chart=element?.closest(".weather-ask-chart");
      if(chart)changedCharts.add(chart);
      if(stage.contains(element))viewportChanges++;
    };
    const describe=e=>{
      if(!refs.has(e)){refs.set(e,"node-"+(handles.size+1));handles.set(refs.get(e),e);}
      const rect=e.getBoundingClientRect();
      return {id:refs.get(e),tag:e.tagName.toLowerCase(),elementId:colorText(e.id,80),
        classes:[...e.classList].slice(0,8),name:colorText(e.getAttribute("aria-label") || e.getAttribute("alt") ||
          (e.matches("button,a,h1,h2,h3,svg,[role=img]") ? e.textContent : ""),100),
        width:Math.round(rect.width),height:Math.round(rect.height)};
    };
    const op=(kind,args)=>{
      if(++calls>96 || !Array.isArray(args) || args.length>4)return null;
      if(kind==="query"){
        const selector=args[0];
        if(typeof selector!=="string" || !selector.trim() || selector.length>220 || /:visited|:has\s*\(/i.test(selector))return [];
        try { return [...root.querySelectorAll(selector)].filter(inScope).slice(0,24).map(describe); }
        catch { return []; }
      }
      if(kind==="clearOverlay"){
        const removed=clearOverlay();
        if(removed)changed(stage);
        return removed;
      }
      if(kind==="cancel"){
        const animation=animations.get(args[0]);
        if(!animation)return false;
        animation.cancel();animations.delete(args[0]);changed(animation.effect?.target);
        return true;
      }
      const element=handles.get(args[0]);
      if(!inScope(element))return null;
      if(kind==="inspect")return {...describe(element),children:[...element.children].filter(inScope).slice(0,12).map(describe)};
      const onStage=stage.contains(element);
      if(onStage ? viewportChanges>=72 : undos.length>=180 || modified-viewportChanges>=24)return null;
      // The fixed boundary itself is not editable.
      if(element===stage && kind!=="append")return null;
      if(kind==="style" && styleObject(args[1],onStage)){
        for(const [key,value] of Object.entries(args[1])){
          const name=cssName(key);
          if((onStage ? viewportChanges>=72 : modified-viewportChanges>=24) || !CSS.supports(name,String(value)))continue;
          const previous=element.style.getPropertyValue(name), priority=element.style.getPropertyPriority(name);
          const before=getComputedStyle(element).getPropertyValue(name);
          const restore=()=>previous ? element.style.setProperty(name,previous,priority) : element.style.removeProperty(name);
          element.style.setProperty(name,String(value));
          if(getComputedStyle(element).getPropertyValue(name)===before){restore();continue;}
          if(!onStage)undos.push(restore);
          changed(element);
        }
        return describe(element);
      }
      if(kind==="text" && editableTags.has(element.tagName.toLowerCase()) && !element.children.length && typeof args[1]==="string"){
        const previous=element.textContent, next=colorText(args[1],300);
        if(previous===next)return describe(element);
        if(!onStage)undos.push(()=>{element.textContent=previous;});
        element.textContent=next;changed(element);
        return describe(element);
      }
      if(kind==="append" && editableTags.has(args[1]) && typeof args[2]==="string" &&
         (!onStage || overlayNodes.size<48) && (args[3]===undefined || styleObject(args[3],onStage)) &&
         !element.matches("svg,canvas,img,video,button,a") && !element.closest("button,a")){
        const added=root.createElement(args[1]);
        added.textContent=colorText(args[2],300);
        for(const [key,value] of Object.entries(args[3]??{})){
          const name=cssName(key);
          if(CSS.supports(name,String(value)))added.style.setProperty(name,String(value));
        }
        element.append(added);
        if(onStage)overlayNodes.set(added,setTimeout(()=>removeOverlayNode(added),45_000));
        else undos.push(()=>added.remove());
        changed(added);
        return describe(added);
      }
      if(kind==="animate" && Array.isArray(args[1]) && args[1].length>=2 && args[1].length<=12 &&
        args[1].every(frame=>styleObject(frame,onStage)) && animations.size<48 && typeof element.animate==="function"){
        const opt=object(args[2]) ? args[2] : {};
        const frames=args[1].map(frame=>Object.fromEntries(Object.entries(frame).filter(([key,val])=>CSS.supports(cssName(key),String(val)))));
        if(frames.some(frame=>!Object.keys(frame).length))return null;
        const duration=finite(opt.duration,120,12000) ? opt.duration : 750;
        const requested=finite(opt.iterations,1,48) ? opt.iterations : 3;
        const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
        const iterations=reduced ? 1 : Math.min(requested,30000/duration);
        const delay=!reduced && finite(opt.delay,-duration,5000) ? opt.delay : 0;
        const easing=["linear","ease","ease-in","ease-out","ease-in-out"].includes(opt.easing) ? opt.easing : "ease-in-out";
        const animation=element.animate(frames,{duration:reduced ? Math.min(250,duration) : duration,iterations,easing,delay});
        const id="animation-"+(++nextAnimation);
        animations.set(id,animation);
        animation.oncancel=()=>animations.delete(id);
        animation.onfinish=()=>{
          animations.delete(id);
          if(onStage && opt.removeOnFinish===true)removeOverlayNode(element);
        };
        changed(element);
        return {id,playState:animation.playState,element:describe(element)};
      }
      return null;
    };
    return new Promise(resolve=>{
      const frame=root.createElement("iframe");
      frame.hidden=true;
      frame.setAttribute("sandbox","allow-scripts");
      frame.setAttribute("aria-hidden","true");
      const policy="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
      frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="'+policy+'"><scr'+'ipt>('+
        frameMain.toString()+')('+JSON.stringify("("+workerMain.toString()+")()")+');</scr'+'ipt>';
      const channel=new MessageChannel();
      function finish(status,value,error){
        clearTimeout(timeout);
        signal?.removeEventListener("abort",abort);
        channel.port1.close();
        frame.remove();
        resolve({status,changed:modified,chartsChanged:[...changedCharts].filter(inScope).length,viewportChanges,...(value!==undefined ? {value} : {}),...(error ? {error} : {})});
      }
      const abort=()=>finish("stopped");
      const timeout=setTimeout(()=>finish("timeout",undefined,"The isolated script did not finish."),4100);
      signal?.addEventListener("abort",abort,{once:true});
      channel.port1.onmessage=event=>{
        const message=event.data;
        if(message?.done){
          finish(message.error ? "script-error" : "complete",message.value,colorText(message.error,180));
        } else if(message?.rpc && finite(message.id,1,10000)){
          let value=null;
          try { value=op(message.op,message.args); } catch {}
          channel.port1.postMessage({reply:true,id:message.id,value});
        }
      };
      frame.addEventListener("load",()=>frame.contentWindow?.postMessage({code},"*",[channel.port2]),{once:true});
      root.body.append(frame);
    });
  }
  return {run,clear};
}
