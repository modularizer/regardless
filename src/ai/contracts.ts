/** Provider-neutral contracts shared by browser, Plat API and background workers. */
export type AgentCapability =
  "chat" | "tools" | "stream" | "structured-output" | "live-steering" | "native-resume" | "effort-control" | "cancel" | "image-input";

export type AgentTransport = "cli" | "hosted-api" | "local-api" | "remote-agent";
export interface AgentDescriptor {
  readonly id: string;
  readonly transport: AgentTransport;
  readonly available: boolean;
  readonly capabilities: readonly AgentCapability[];
  readonly models: readonly string[];
  readonly unavailableReason?: string;
}

export type AgentEvent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "tool-proposed"; readonly callId: string; readonly tool: string; readonly input: unknown }
  | { readonly kind: "tool-result"; readonly callId: string; readonly output: unknown }
  | { readonly kind: "progress"; readonly message: string }
  | { readonly kind: "usage"; readonly inputTokens?: number; readonly outputTokens?: number; readonly estimatedCostUsd?: number }
  | { readonly kind: "finished"; readonly outcome: "succeeded" | "failed" | "cancelled"; readonly reason?: string };

export interface AgentRequest {
  readonly runId: string;
  readonly prompt: string;
  readonly model?: string;
  readonly sessionToken?: string;
  readonly effort?: "low" | "medium" | "high";
  readonly allowedTools: readonly string[];
}

export interface AgentSession {
  readonly providerId: string;
  run(request: AgentRequest, emit: (event: AgentEvent) => Promise<void>, signal: AbortSignal): Promise<void>;
  steer?(message: string): Promise<"delivered" | "queued">;
}

export interface AgentAdapter {
  discover(): Promise<AgentDescriptor>;
  openSession(): Promise<AgentSession>;
}

export function supports(descriptor: AgentDescriptor, capability: AgentCapability): boolean {
  return descriptor.available && descriptor.capabilities.includes(capability);
}

export function validateRequest(descriptor: AgentDescriptor, request: AgentRequest): void {
  if (!descriptor.available) throw new Error(descriptor.unavailableReason ?? "Agent unavailable");
  if (!supports(descriptor, "chat")) throw new Error("Agent does not support chat");
  if (request.allowedTools.length > 0 && !supports(descriptor, "tools")) {
    throw new Error("Agent cannot call tools");
  }
  if (request.effort !== undefined && !supports(descriptor, "effort-control")) {
    throw new Error("Agent does not support effort controls");
  }
  if (request.sessionToken !== undefined && !supports(descriptor, "native-resume")) {
    throw new Error("Agent does not support native session resume");
  }
  if (request.model !== undefined && !descriptor.models.includes(request.model)) {
    throw new Error("Requested model is not advertised by the adapter");
  }
}
