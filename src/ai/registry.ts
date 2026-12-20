/** Discover providers without loading their credentials into application clients. */
import type { AgentAdapter, AgentDescriptor } from "./contracts.js";

export class AgentRegistry {
  private readonly adapters = new Map<string, AgentAdapter>();

  register(id: string, adapter: AgentAdapter): void {
    if (!id.trim() || this.adapters.has(id)) throw new Error("Duplicate or empty agent adapter ID");
    this.adapters.set(id, adapter);
  }

  async discover(): Promise<readonly AgentDescriptor[]> {
    const found: AgentDescriptor[] = [];
    for (const [id, adapter] of this.adapters) {
      try {
        const descriptor = await adapter.discover();
        if (descriptor.id !== id) throw new Error("Adapter identity mismatch");
        found.push(descriptor);
      } catch (error) {
        found.push({
          id,
          transport: "remote-agent",
          available: false,
          capabilities: [],
          models: [],
          unavailableReason: error instanceof Error ? error.message : "Discovery failed",
        });
      }
    }
    return found;
  }

  get(id: string): AgentAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) throw new Error("Unknown agent adapter");
    return adapter;
  }
}
