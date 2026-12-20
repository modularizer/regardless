import { describe, expect, it } from "vitest";
import { supports, validateRequest, type AgentDescriptor, type AgentRequest } from "./contracts.js";

const provider: AgentDescriptor = { id: "mock", transport: "cli", available: true, capabilities: ["chat", "stream"], models: ["test"] };
const request: AgentRequest = { runId: "r1", prompt: "Forecast?", allowedTools: [] };

describe("agent capability contracts", () => {
  it("allows supported requests", () => expect(() => validateRequest(provider, request)).not.toThrow());
  it("rejects unsupported tools", () =>
    expect(() => validateRequest(provider, { ...request, allowedTools: ["weather.read"] })).toThrow("cannot call tools"));
  it("rejects invented reasoning controls", () =>
    expect(() => validateRequest(provider, { ...request, effort: "high" })).toThrow("effort controls"));
  it("rejects invented resume", () =>
    expect(() => validateRequest(provider, { ...request, sessionToken: "old" })).toThrow("native session resume"));
  it("rejects unavailable adapters", () => expect(supports({ ...provider, available: false }, "chat")).toBe(false));
  it("rejects unadvertised models", () =>
    expect(() => validateRequest(provider, { ...request, model: "other" })).toThrow("not advertised"));
});
