import { record } from "../weather/model.js";
/** Host launcher RPC. Never expose its address or secret to a browser. */
import type { ParserRequest } from "./history-plan-platform.js";

type HostProgram = "claude-code" | "codex-cli" | "kilo" | "freepi";
type HostProgramModel = `host-${HostProgram}:${string}`;

export function isHostProgramModel(value: unknown): value is HostProgramModel {
  return typeof value === "string" && /^host-(?:claude-code|codex-cli|kilo|freepi):[\w./:-]{1,120}$/.test(value);
}

function bridge(setting = process.env.REGARDLESS_CLAUDE_ASK_BRIDGE) {
  const match = /^(\d{1,5}):([a-f0-9]{64})$/.exec(setting ?? "");
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) return null;
  return { url: "http://127.0.0.1:" + match[1], authorization: "Bearer " + match[2] };
}
type Bridge = NonNullable<ReturnType<typeof bridge>>;

const hostMessages = Object.freeze({
  "claude-login": "Claude Code’s login needs attention on the host.",
  "claude-limit": "Claude Code hit an account or usage limit. Check the host CLI’s usage.",
  "claude-provider-busy":
    "The Claude service is temporarily throttled or busy. This does not establish that your account ran out of usage.",
  "claude-model": "That model is no longer available in Claude Code. Choose another model.",
  "claude-budget": "Claude Code hit Ask’s per-question budget before it finished.",
  "claude-timeout": "Ask’s Claude bridge reached its own deadline.",
  "claude-output": "Claude Code replied, but its answer wasn’t a valid weather view.",
  "claude-unavailable": "The host Claude Code connection isn’t ready. Check its login or restart Regardless.",
  "claude-busy": "Claude Code is already handling a request.",
  "regardless-active-session": "Another Regardless request is still using the local Claude Code bridge.",
  "claude-failed": "Claude Code couldn’t complete the request. Check that it can answer in your host terminal.",
});
function hostMessage(code: string): string {
  return Object.entries(hostMessages).find(([key]) => key === code)?.[1] ?? hostMessages["claude-failed"];
}
export class HostAskError extends Error {
  constructor(
    message: string,
    readonly rejectedReply?: string,
  ) {
    super(message);
  }
}
async function request(
  connection: Bridge,
  path: "/status" | "/programs" | "/weather-card" | "/weather-conversation" | "/checkout",
  input?: object,
  fetcher = fetch,
  cancel?: AbortSignal,
) {
  const claudeRun =
    path === "/weather-conversation" || (path === "/weather-card" && input && "program" in input && input.program === "claude-code");
  const budget = claudeRun ? undefined : AbortSignal.timeout(input ? 36_000 : 22_000);
  const response = await fetcher(connection.url + path, {
    method: input ? "POST" : "GET",
    headers: { authorization: connection.authorization, ...(input ? { "content-type": "application/json" } : {}) },
    ...(input ? { body: JSON.stringify(input) } : {}),
    redirect: "error",
    signal: cancel && budget ? AbortSignal.any([budget, cancel]) : (cancel ?? budget ?? null),
  });
  if (!response.body) throw new Error("The host AI program could not complete the request.");
  const reader = response.body.getReader();
  try {
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 20_000) throw new Error("The host AI program returned an oversized response.");
      chunks.push(value);
    }
    const data = record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (!response.ok) {
      if (response.status === 404 && path === "/weather-conversation") return { status: "native-unavailable" };
      const code = data?.code;
      if (typeof code === "string" && Object.hasOwn(hostMessages, code))
        throw new HostAskError(
          hostMessage(code),
          code === "claude-output" && typeof data.rejectedReply === "string" && data.rejectedReply.length <= 2_000
            ? data.rejectedReply
            : undefined,
        );
      throw new Error("The host AI program could not complete the request.");
    }
    return data;
  } finally {
    await reader.cancel();
  }
}

function rows(program: HostProgram, raw: unknown) {
  return (Array.isArray(raw) ? raw.slice(0, 24) : []).flatMap((value) => {
    const row = record(value);
    if (typeof row.model !== "string" || typeof row.label !== "string") return [];
    const id = "host-" + program + ":" + row.model;
    if (!isHostProgramModel(id)) return [];
    const provider = typeof row.provider === "string" ? row.provider.slice(0, 48) : undefined;
    return [{ id, label: row.label.trim().slice(0, 95), ...(provider ? { provider } : {}), cloud: true }];
  });
}

export async function bridgeHostPrograms(fetcher = fetch, connection = bridge()) {
  if (!connection) return null;
  const [claude, others] = await Promise.all([
    request(connection, "/status", undefined, fetcher).catch(() => undefined),
    request(connection, "/programs", undefined, fetcher).catch(() => undefined),
  ]);
  const state = claude?.status;
  const claudeModels = state === "ready" ? rows("claude-code", claude?.models) : [];
  const reasons = new Map<string, string>();
  if (!claudeModels.length)
    reasons.set(
      "host-claude-code",
      state === "login"
        ? "Claude Code needs its normal Claude login on the host."
        : state === "account"
          ? "Claude Code needs a verified personal Claude subscription for this connection."
          : state === "unsupported"
            ? "Update Claude Code for safe headless use, or check whether the CLI is managed on this host."
            : state === "catalog"
              ? "Claude Code didn't report exact model IDs. Update the host CLI."
              : "The local Claude Code connection is not ready.",
    );
  const models = [...claudeModels];
  for (const program of ["codex-cli", "kilo", "freepi"] as const) {
    const result = others?.[program];
    if (result && typeof result === "object") {
      if ("models" in result) models.push(...rows(program, result.models));
      if ("reason" in result && typeof result.reason === "string") reasons.set("host-" + program, result.reason.slice(0, 220));
    }
  }
  return { models, reasons };
}

export async function runHostProgram(
  model: HostProgramModel,
  config: ParserRequest,
  fetcher = fetch,
  connection = bridge(),
  cancel?: AbortSignal,
) {
  if (!connection || !isHostProgramModel(model) || (config.name !== "weather_card_intent" && config.name !== "weather_workflow_decision"))
    throw new Error("The host AI program is not available.");
  const values = record(JSON.parse(config.input.question));
  const { question, selected, previous, recent, repair } = values;
  const [program, ...name] = model.slice(5).split(":");
  try {
    const result = await request(
      connection,
      "/weather-card",
      {
        program,
        model: name.join(":"),
        ...(config.name === "weather_workflow_decision"
          ? { workflow: { ...values, allowCloud: true } }
          : { today: config.input.today, question, selected, previous, recent, repair }),
      },
      fetcher,
      cancel,
    );
    return config.name === "weather_workflow_decision" ? result.decision : result.card;
  } catch (error) {
    cancel?.throwIfAborted();
    if (program !== "claude-code" || error instanceof HostAskError) throw error;
    throw new HostAskError(
      error instanceof Error && error.name === "TimeoutError" ? hostMessages["claude-timeout"] : hostMessages["claude-unavailable"],
    );
  }
}

/** The host owns the tracked checkout; the application container cannot read Git metadata. */
export async function runHostCheckout(action: "list" | "read" | "edit", input: object, connection = bridge()) {
  if (!connection) throw new Error("Local checkout host is not running.");
  return request(connection, "/checkout", { action, input });
}

export async function runHostConversation(
  model: HostProgramModel,
  input: Record<string, unknown>,
  cancel?: AbortSignal,
  onProgress?: (data: { label: string; detail?: string }) => void,
  fetcher = fetch,
  connection = bridge(),
) {
  if (!connection || !model.startsWith("host-claude-code:")) return { status: "native-unavailable" };
  const { question, today, recent, point, uiKey, temperatureUnit } = input;
  const payload = {
    model: model.slice("host-claude-code:".length),
    question,
    today,
    recent,
    point,
    uiKey,
    temperatureUnit: temperatureUnit === "c" ? "c" : "f",
  };
  if (!onProgress) return request(connection, "/weather-conversation", payload, fetcher, cancel);
  const response = await fetcher(connection.url + "/weather-conversation", {
    method: "POST",
    redirect: "error",
    signal: cancel ?? null,
    headers: { authorization: connection.authorization, "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify(payload),
  });
  if (response.status === 404) return { status: "native-unavailable" };
  if (!response.ok) {
    const fault = record(await response.json().catch(() => null));
    throw new HostAskError((typeof fault.code === "string" ? hostMessage(fault.code) : undefined) ?? hostMessages["claude-failed"]);
  }
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return record(await response.json());
  if (!response.body) return { status: "native-unavailable" };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      if (rest.length > 65_000 || lines.some((line) => line.length > 65_000))
        throw new HostAskError("Claude Code returned an oversized event.");
      for (const line of lines) {
        const event = record(JSON.parse(line));
        if (event?.type === "progress" && typeof event.label === "string" && event.label.length <= 100)
          onProgress({
            label: event.label,
            ...(typeof event.detail === "string" && event.detail.length <= 180 ? { detail: event.detail } : {}),
          });
        else if (event?.type === "error") throw new HostAskError((typeof event.code === "string" ? hostMessage(event.code) : undefined) ?? hostMessages["claude-failed"]);
        else if (event?.type === "result") {
          const { type: _type, ...result } = event;
          return result;
        }
      }
    }
  } finally {
    await reader.cancel();
  }
  throw new HostAskError(hostMessages["claude-failed"]);
}
