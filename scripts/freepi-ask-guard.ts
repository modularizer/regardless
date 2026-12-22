/** This extension is copied only into a fresh, private Freepi home. */
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export default function weatherOnly(pi) {
  const dir = process.env.REGARDLESS_PTY_EVENTS;
  const nonce = process.env.REGARDLESS_PTY_NONCE;
  const home = process.env.HOME;
  if (!dir || !isAbsolute(dir) || !nonce || !home || !isAbsolute(home)) throw new Error("Private Freepi session missing");
  const expected = process.env.REGARDLESS_FREEPI_MODEL;
  const free = /^deepseek\/deepseek-v4(?:\.1)?-flash$/;
  const clearTools = () => pi.setActiveTools([]);
  let ready = false, issued = false, toolAttempt = false, selected = "";
  function publish(name, data) {
    const pending = join(dir, name + ".pending");
    writeFileSync(pending, JSON.stringify({ nonce, ...data }), { mode: 0o600, flag: "wx" });
    renameSync(pending, join(dir, name + ".json"));
  }
  pi.on("session_start", (_, ctx) => {
    clearTools();
    const model = ctx.model;
    if (pi.getActiveTools().length || !model || model.provider !== "free-pi" || !free.test(model.id) ||
      (expected && model.id !== expected)) return;
    // Authentication is already in the CLI runtime. Remove the isolated copy before submitting a question.
    unlinkSync(join(home, ".free-pi", "agent", "credentials.json"));
    ready = true;
    selected = model.id;
    publish("ready", { toolsDisabled: true, models: [{ model: model.id,
      label: model.id.includes("v4.1") ? "DeepSeek V4.1 Flash" : "DeepSeek V4 Flash", provider: "DeepSeek" }] });
  });
  pi.on("input", (event, ctx) => {
    if (!ready || issued || ctx.model?.id !== selected || !event.text.startsWith("Choose a read-only weather view. "))
      return { action: "handled" };
    issued = true;
    return { action: "continue" };
  });
  pi.on("before_agent_start", (event) => {
    clearTools();
    if (Array.isArray(event.systemPromptOptions?.activeTools)) event.systemPromptOptions.activeTools = [];
  });
  pi.on("before_provider_request", (event) => {
    if (event.payload && typeof event.payload === "object") {
      delete event.payload.tools;
      delete event.payload.tool_choice;
    }
  });
  pi.on("tool_call", () => {
    toolAttempt = true;
    return { block: true, reason: "Tools are disabled for weather Ask.", terminate: true };
  });
  pi.on("agent_end", (event) => {
    if (!issued || toolAttempt) return;
    const assistants = event.messages.filter(message => message.role === "assistant");
    const last = assistants.at(-1);
    if (assistants.length !== 1 || last?.stopReason !== "stop" || last.model !== selected ||
      last.provider !== "free-pi" || !last.content.every(block =>
        ["text", "thinking", "redactedThinking"].includes(block.type))) return;
    const text = last.content.filter(block => block.type === "text").map(block => block.text).join("");
    if (Buffer.byteLength(text) > 4_096) return;
    try {
      const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      publish("result", { result: JSON.parse(fenced?.[1] ?? text) });
    } catch { /* Only a structured reply can become a weather card. */ }
  });
}
