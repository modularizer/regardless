/** Claude returns ordinary JSON text inside its print-mode result. A weather card is not a tool call. */
export function claudeWeatherPrompt(config) {
  const schema = JSON.stringify(config.schema);
  if (schema.length > 5_000 || config.instructions.length > 9_000) throw new Error("Interpreter framing exceeded its limit.");
  return config.instructions + "\n\nWrite exactly one JSON object directly as your final reply, with no extra text. Use this schema: " + schema;
}

export function claudeWeatherFailure(stdout) {
  let response;
  try { response = JSON.parse(stdout); } catch {
    for(const line of String(stdout).trim().split("\n").reverse()){
      try { const last=JSON.parse(line);if(last?.type==="result"){response=last;break;} } catch {}
    }
  }
  if (response?.type !== "result" || response.is_error !== true) return "claude-failed";
  const error = response.api_error ?? response.api_error_type ?? response.terminal_reason;
  if (["authentication_failed", "no_credential", "oauth_org_not_allowed", "cloud_credential_error"].includes(error))
    return "claude-login";
  if (["usage_limit","account_limit","account_on_hold","billing_error"].includes(error) ||
    response.api_error_status===402) return "claude-limit";
  if (["rate_limit","overloaded"].includes(error) || [429,529].includes(response.api_error_status)) return "claude-provider-busy";
  if (error === "model_not_found" || response.api_error_status === 404) return "claude-model";
  if (response.subtype === "error_max_budget_usd" || error === "max_budget_usd") return "claude-budget";
  return "claude-failed";
}

export function decodeClaudeWeatherResult(stdout) {
  const response = JSON.parse(stdout);
  if (response?.type !== "result" || response.subtype !== "success" || response.is_error !== false
    || typeof response.result !== "string" || Buffer.byteLength(response.result) > 4_096)
    throw new Error("Claude did not return a completed weather reply.");
  const text = response.result.trim();
  const onlyFence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  const value = JSON.parse(onlyFence?.[1] ?? text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Claude did not return a weather object.");
  return value;
}

/** Only the final answer is eligible. Never forward the CLI envelope, stderr, or a failed session. */
export function rejectedClaudeWeatherReply(stdout, bridgeSecret, limit=2000) {
  let result;
  try { result = JSON.parse(stdout); } catch { return; }
  if (result?.type !== "result" || result.subtype !== "success" || result.is_error !== false || typeof result.result !== "string") return;
  let text = result.result;
  if (bridgeSecret) text = text.replaceAll(bridgeSecret, "[redacted]");
  text = text
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi, "[redacted private key]")
    .replace(/(?:sk-(?:ant-|proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|gsk_|AKIA|ASIA)[a-z\d_-]{8,}/gi, "[redacted token]")
    .replace(/\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted token]")
    .replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, "[redacted ID]")
    .replace(/^.*(?:\bauthorization\b|\bbearer\s|\b(?:api[_ -]?key|oauth|password|cookie|secret|credentials?|session[ _-]?(?:id|token)|access[ _-]?token|refresh[ _-]?token)\b\s*["']?\s*[:=]).*$/gim, "[redacted credential line]")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  if (text) return text.length > limit ? text.slice(0, limit-1) + "…" : text;
}
