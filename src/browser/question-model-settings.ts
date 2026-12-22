import { configureBrowserModel, connectBrowserCloudflare, groqModel, prepareDeviceModel } from "./question-model.js";

export function installBrowserModelSettings() {
  const mounting = document.querySelector("#home-ask-connect [data-home-ask-model], #ask-history-context");
  if (!mounting) return;
  const label = (text: string, name: string, placeholder: string, type = "text") => {
    const node = document.createElement("label");
    node.textContent = text + " ";
    const input = document.createElement("input");
    input.type = type;
    input.name = name;
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.spellcheck = false;
    node.append(input);
    return { node, input };
  };
  const panel = document.createElement("div");
  panel.hidden = true;
  panel.id = "browser-model-options";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "secondary";
  open.textContent = "Choose AI";
  open.setAttribute("aria-controls", panel.id);
  open.setAttribute("aria-expanded", "false");
  const home=mounting.matches("[data-home-ask-model]");
  let connection: AbortController|undefined;
  open.onclick = () => { panel.hidden = !panel.hidden; open.setAttribute("aria-expanded", String(!panel.hidden)); };
  const buttons = document.createElement("div");
  buttons.className = "ask-lead-grid";
  const endpoint = label("Endpoint", "model-endpoint", "https://example.com/v1/chat/completions", "url");
  const model = label("Model ID", "model-id", groqModel);
  const key = label("API key", "model-key", "Not saved", "password");
  const connect = document.createElement("button");
  connect.type = "button";
  connect.textContent = "Connect";
  const status = document.createElement("p");
  status.className = "muted";
  status.setAttribute("role", "status");
  status.textContent = "Off";
  const description = document.createElement("p");
  description.className = "muted";
  let provider: "off" | "device" | "groq" | "cloudflare" | "custom" = "off";
  const modes = [
    ["Off", "off"], ["On-device", "device"], ["Groq", "groq"], ["Cloudflare", "cloudflare"], ["Own endpoint", "custom"],
  ] as const;
  const update = () => {
    endpoint.node.hidden = provider !== "custom" && provider !== "cloudflare";
    endpoint.input.placeholder=provider==="cloudflare" ? "Same-origin Worker" : "https://example.com/v1/chat/completions";
    model.node.hidden = key.node.hidden = !["groq","custom"].includes(provider);
    model.input.placeholder=provider==="groq" ? groqModel : "Provider model ID";
    connect.textContent = provider === "off" ? "Disconnect browser models" : provider === "device" ? "Set up on-device AI" : "Connect for this tab";
    buttons.hidden=home;
    description.textContent = provider === "device"
      ? "Uses your browser’s model, if supported. It may need a one-time download."
      : provider === "off" ? "Exact search still works without a model."
        : provider === "cloudflare" ? "Leave the endpoint blank to use this site’s Worker."
        : "This tab sends questions directly to the selected provider.";
    for (const control of buttons.querySelectorAll("button")) control.setAttribute("aria-pressed", String(control.value === provider));
  };
  const select=(value:typeof provider)=>{
    if(provider!==value){
      connection?.abort();
      key.input.value="";
      model.input.value="";
      endpoint.input.value="";
      status.textContent="";
    }
    provider=value;
    update();
  };
  for (const [title, value] of modes) {
    const button = document.createElement("button");
    button.type = "button";
    button.value = value;
    button.className = "secondary";
    button.textContent = title;
    button.onclick = ()=>select(value);
    buttons.append(button);
  }
  connect.onclick = async () => {
    const selected=provider;
    connection?.abort();
    const controller=new AbortController();
    connection=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(18000)]);
    connect.disabled=true;
    status.textContent=selected==="device" ? "Preparing the browser model…" : "Checking access…";
    const apiKey=key.input.value;
    key.input.value="";
    try {
      if(selected==="cloudflare")status.textContent=await connectBrowserCloudflare(endpoint.input.value,signal);
      else {
        if(selected==="device")await prepareDeviceModel();
        signal.throwIfAborted();
        status.textContent=configureBrowserModel({provider:selected,endpoint:endpoint.input.value,model:model.input.value,key:apiKey});
      }
      if(home && !signal.aborted)mounting.dispatchEvent(new CustomEvent("regardless-browser-ai-connected",{bubbles:true,detail:selected}));
    } catch (error) {
      if(!controller.signal.aborted)status.textContent=error instanceof Error ? error.message : "Couldn’t configure this model.";
    } finally { if(connection===controller)connect.disabled=false; }
  };
  if(home){
    open.hidden=true;
    panel.hidden=false;
    mounting.addEventListener("regardless-browser-ai-setup",event=>{
      const kind=(event as CustomEvent<string>).detail;
      if(kind==="cloudflare"){select(kind);endpoint.input.focus();}
    });
    mounting.closest("dialog")?.addEventListener("close",()=>{connection?.abort();key.input.value="";});
  }
  update();
  panel.append(buttons, description, endpoint.node, model.node, key.node, connect, status);
  mounting.append(open, panel);
}

