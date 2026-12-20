// Setup actions happen locally, before Ask can send text to any language model.
export function agentAccessIntent(input) {
  if (typeof input!=="string") return null;
  const q=input.trim().toLowerCase().replace(/[.!?]+$/,"").trim();
  if (/^(?:please )?(?:(?:set up|setup|connect|add|authorize|manage) (?:an? |my |the )?(?:external )?agents?(?: (?:to (?:the )?(?:api|gateway|regardless)|access|connection))?|(?:agent|api agent) (?:setup|access|connection|credentials)|(?:manage|list|show) (?:my |the )?agent (?:keys|tokens|credentials|access))$/.test(q)) return {name:""};
  const explicit=/^(?:please )?(?:create|generate|issue|add) (?:an? )?(?:agent (?:api key|key|token|credential)|(?:api key|token|credential) for (?:an? |the )?agent)(?: (?:for|called|named) ([a-z][a-z0-9_-]{0,47}))?$/.exec(q);
  return explicit ? {name:explicit[1] ?? ""} : null;
}

export function mountAgentAccess(dialog) {
  if(!dialog) return {open(){}};
  const find=selector=>dialog.querySelector(selector);
  const form=find("[data-agent-enroll]"),name=form.elements.namedItem("agentName"),create=form.querySelector("button");
  const codeLabel=document.createElement("label"),codeEdit=document.createElement("input");
  codeEdit.type="checkbox";
  codeLabel.style.cssText="display:flex;align-items:center;gap:.45rem;flex:0 0 100%";
  codeEdit.style.cssText="width:1rem;height:1rem;margin:0";
  codeLabel.hidden=true;
  codeLabel.append(codeEdit,document.createTextNode(" Allow editing the development checkout"));
  form.insertBefore(codeLabel,create);
  const unlock=find("[data-agent-unlock]"), unlockButton=unlock.querySelector("button");
  const password=find("[data-agent-admin-password]"), adminToken=find("[data-agent-admin-token]");
  const agents=find("[data-agent-access-list]"), keyArea=find("[data-agent-access-key]"), key=find("[data-agent-access-token]");
  const messages=find("[data-agent-access-status]"), endpoint=find("[data-agent-access-endpoint]");
  const reveal=find("[data-agent-access-reveal]"),copy=find("[data-agent-access-copy]");
  let controller,locked=false,adminOptions=null;
  function wipe(){key.value="";key.type="password";keyArea.hidden=true;reveal.textContent="Show";}
  function lock(on){locked=on;create.disabled=on;codeEdit.disabled=on;unlockButton.disabled=on;for(const button of agents.querySelectorAll("button"))button.disabled=on;}
  const request=async(route,value,bearer)=>{
    const active=controller;
    const response=await fetch("./"+route,{
      signal:active.signal,cache:"no-store",headers:{Accept:"application/json","X-Regardless-Local":"1",...(value ? {"Content-Type":"application/json"} : {}),...(bearer ? {Authorization:"Bearer "+bearer} : {})},
      ...(value ? {method:"POST",body:JSON.stringify(value)} : {}),
    });
    const raw=await response.json().catch(()=>null);
    active.signal.throwIfAborted();
    if(!response.ok)throw Object.assign(Error(raw?.error ?? "Agent setup is unavailable."),{status:response.status});
    return raw;
  };
  function setEndpoint(port){
    endpoint.textContent=Number.isInteger(port) && port>=1024 && port<=65535 ? "Local MCP address when the gateway is running: http://127.0.0.1:"+port+"/mcp" : "";
  }
  function paint(rows){
    agents.replaceChildren();
    for(const {id,codeEdit} of rows??[]){
      if(typeof id!=="string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(id))continue;
      const item=document.createElement("li"),label=document.createElement("span"),button=document.createElement("button");
      label.textContent=id+(codeEdit===true ? " · Code edits" : "");
      button.type="button";button.textContent="Revoke";button.setAttribute("aria-label","Revoke "+id);
      let armed=false;
      button.onclick=async()=>{
        if(locked)return;
        if(!armed){armed=true;button.textContent="Confirm revoke";button.setAttribute("aria-label","Confirm revoke "+id);return;}
        const active=controller;
        lock(true);messages.textContent="";
        try {
          await request("api/admin/agentConnectRevoke",{id});
          if(controller===active){ wipe(); await load(); messages.textContent=id+" revoked."; }
        } catch(error){if(!active.signal.aborted)messages.textContent=error.message;}
        finally{if(controller===active)lock(false);}
      };
      item.append(label,button);agents.append(item);
    }
  }
  async function load(){
    const data=await request("api/admin/agentConnectCredentials");
    paint(data?.agents);setEndpoint(data?.gatewayPort);
    codeLabel.hidden=data?.codeEditAvailable!==true;
    if(codeLabel.hidden)codeEdit.checked=false;
    unlock.hidden=true;form.hidden=false;
  }
  async function check(){
    try {await load();messages.textContent="";}
    catch(error){
      if(error.status!==401)throw error;
      const data=await request("api/admin/browser");
      adminOptions=data;
      const first=data.state==="unclaimed" && !data.passwordConfigured && !data.tokenConfigured;
      if(!first && !data.passwordConfigured && !data.tokenConfigured) {
        messages.textContent="Open Ask in the browser already enrolled as this host’s administrator.";
        return;
      }
      password.closest("label").hidden=!data.passwordConfigured;
      adminToken.closest("label").hidden=!data.tokenConfigured;
      unlock.hidden=false;
      unlockButton.textContent=first ? "Enable setup in this browser" : "Unlock local setup";
      messages.textContent=first ? "This host hasn't enrolled a local admin browser yet." : "Unlock as this host’s administrator to manage agent credentials.";
    }
  }
  unlock.addEventListener("submit",async event=>{
    event.preventDefault();
    if(locked || !adminOptions || !controller)return;
    const active=controller, secret=password.value, bearer=adminToken.value.trim();
    password.value="";adminToken.value="";
    if((adminOptions.passwordConfigured || adminOptions.tokenConfigured) && !secret && !bearer) {
      messages.textContent="Enter your configured admin password or login token.";return;
    }
    lock(true);
    try {
      await request("api/admin/browser",bearer ? {recover:true} : secret ? {password:secret} : {},bearer);
      if(controller===active)await check();
    } catch(error){if(!active.signal.aborted)messages.textContent=error.message;}
    finally{if(controller===active)lock(false);}
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(locked||!controller)return;
    const active=controller,id=name.value.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(id)) { messages.textContent="Use a lowercase name, like weather-assistant.";return; }
    wipe();lock(true);messages.textContent="";
    try {
      const data=await request("api/admin/agentConnectIssue",{name:id,...(codeEdit.checked && !codeLabel.hidden ? {codeEdit:true} : {})});
      if(typeof data?.token!=="string" || !/^[A-Za-z0-9_-]{32,128}$/.test(data.token))throw Error("The gateway didn’t return a credential.");
      key.value=data.token;
      keyArea.hidden=false;
      setEndpoint(data.gatewayPort);
      messages.textContent="Credential created for "+id+". Copy it now; it won’t be shown again.";
      name.value="";codeEdit.checked=false;
      try {await load();}catch{/* Keep the one-time key available for the user to copy. */}
    } catch(error){if(!active.signal.aborted)messages.textContent=error.message;}
    finally{if(controller===active)lock(false);}
  });
  reveal.onclick=()=>{ const visible=key.type==="text";key.type=visible ? "password" : "text";reveal.textContent=visible ? "Show" : "Hide";};
  copy.onclick=async()=>{
    if(!key.value)return;
    try {await navigator.clipboard.writeText(key.value);messages.textContent="Copied. Paste it into your agent client’s secret field.";}
    catch {key.type="text";key.focus();key.select();reveal.textContent="Hide";messages.textContent="The key is selected. Copy it into your agent client’s secret field.";}
  };
  find("[data-agent-access-close]").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{controller?.abort();controller=null;password.value="";adminToken.value="";adminOptions=null;wipe();lock(false);});
  return {open(initial=""){
    if(dialog.open)return;
    wipe();agents.replaceChildren();endpoint.textContent="";name.value=initial;codeEdit.checked=false;
    form.hidden=true;unlock.hidden=true;messages.textContent="Checking access…";
    controller=new AbortController();
    const active=controller;
    lock(true);dialog.showModal();
    void check().catch(error=>{
      if(!active.signal.aborted)messages.textContent=error.message;
    }).finally(()=>{if(controller===active)lock(false);});
  }};
}
