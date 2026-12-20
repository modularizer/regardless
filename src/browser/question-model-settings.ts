import { configureBrowserModel, groqModel, prepareDeviceModel } from "./question-model.js";

export function installBrowserModelSettings() {
  const mounting = document.querySelector("#ask-history-context, [data-home-ask-model]");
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
  let provider: "off" | "device" | "groq" | "custom" = "off";
  const modes = [
    ["Off", "off"], ["On-device", "device"], ["Groq", "groq"], ["Own endpoint", "custom"],
  ] as const;
  const update = () => {
    endpoint.node.hidden = provider !== "custom";
    model.node.hidden = key.node.hidden = provider !== "groq" && provider !== "custom";
    connect.hidden = provider === "off";
    connect.textContent = provider === "device" ? "Set up on-device AI" : "Connect for this tab";
    description.textContent = provider === "device"
      ? "Uses your browser’s model, if supported. It may need a one-time download."
      : provider === "off" ? "Exact search still works without a model."
        : "Use a dedicated limited key. When you allow model help, your question goes directly to this provider.";
    for (const control of buttons.querySelectorAll("button")) control.setAttribute("aria-pressed", String(control.value === provider));
  };
  for (const [title, value] of modes) {
    const button = document.createElement("button");
    button.type = "button";
    button.value = value;
    button.className = "secondary";
    button.textContent = title;
    button.onclick = () => {
      if (provider !== value) {
        key.input.value = "";
        model.input.value = "";
        status.textContent = configureBrowserModel({ provider: "off" });
      }
      provider = value;
      update();
    };
    buttons.append(button);
  }
  connect.onclick = async () => {
    const selected = provider;
    if (selected === "off") return;
    connect.disabled = true;
    status.textContent = selected === "device" ? "Preparing the browser model…" : "";
    try {
      if (selected === "device") await prepareDeviceModel();
      if (selected === provider) status.textContent = configureBrowserModel({
        provider: selected, endpoint: endpoint.input.value, model: model.input.value, key: key.input.value,
      });
    } catch (error) {
      if (selected === provider) status.textContent = error instanceof Error ? error.message : "Couldn’t configure this model.";
    } finally { key.input.value = ""; connect.disabled = false; }
  };
  update();
  panel.append(buttons, description, endpoint.node, model.node, key.node, connect, status);
  if (mounting.matches("[data-home-ask-model]")) open.textContent = "Connect AI";
  mounting.append(open, panel);
}

