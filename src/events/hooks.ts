/** Typed in-process hooks; dispatch is performed by a future outbox consumer. */
import type { EventEnvelope } from "./contracts.js";
export type EventHandler<T = unknown> = (event: EventEnvelope<T>, signal: AbortSignal) => Promise<void>;
export interface EventHook {
  readonly id: string;
  readonly eventType: string;
  readonly handle: EventHandler;
}
export class HookRegistry {
  private readonly hooks = new Map<string, EventHook>();
  register(hook: EventHook): void {
    if (!hook.id || !hook.eventType || this.hooks.has(hook.id)) throw new Error("Duplicate or invalid event hook");
    this.hooks.set(hook.id, hook);
  }
  matching(type: string): readonly EventHook[] {
    return [...this.hooks.values()].filter((hook) => hook.eventType === type);
  }
}
