import { describe, expect, it } from "vitest";
import { AgentRegistry } from "./registry.js";

describe("agent registry", () => {
  it("reports failed discovery without pretending a provider is available", async () => {
    const registry = new AgentRegistry();
    registry.register("broken", {
      discover: async () => {
        throw new Error("CLI missing");
      },
      openSession: async () => {
        throw new Error("not implemented");
      },
    });
    expect(await registry.discover()).toEqual([
      { id: "broken", transport: "remote-agent", available: false, capabilities: [], models: [], unavailableReason: "CLI missing" },
    ]);
  });
  it("rejects duplicate registrations", () => {
    const registry = new AgentRegistry();
    const adapter = {
      discover: async () => ({ id: "a", transport: "cli" as const, available: true, capabilities: [] as const, models: [] as const }),
      openSession: async () => {
        throw new Error("not implemented");
      },
    };
    registry.register("a", adapter);
    expect(() => registry.register("a", adapter)).toThrow("Duplicate");
  });
});
