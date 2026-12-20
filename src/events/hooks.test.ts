import { describe, expect, it } from "vitest";
import { HookRegistry } from "./hooks.js";
describe("hook registry", () => {
  it("matches only registered event types", () => {
    const registry = new HookRegistry();
    registry.register({ id: "x", eventType: "forecast.issued", handle: async () => {} });
    expect(registry.matching("forecast.issued")).toHaveLength(1);
    expect(registry.matching("agent.started")).toHaveLength(0);
  });
  it("rejects duplicate IDs", () => {
    const registry = new HookRegistry();
    const hook = { id: "x", eventType: "x", handle: async () => {} };
    registry.register(hook);
    expect(() => registry.register(hook)).toThrow();
  });
});
