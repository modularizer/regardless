/** Domain events: durable facts, not transient UI status messages. */
export interface EventEnvelope<T = unknown> {
  readonly id: string;
  readonly type: string;
  readonly version: number;
  readonly aggregateId: string;
  readonly aggregateSequence: number;
  readonly recordedAt: string;
  readonly occurredAt: string;
  readonly scope: { readonly ownerId: string };
  readonly correlationId: string;
  readonly causationId?: string;
  readonly payload: T;
}
export type StreamFrame<T = unknown> =
  | { readonly kind: "event"; readonly cursor: string; readonly event: EventEnvelope<T> }
  | { readonly kind: "ready"; readonly cursor: string }
  | { readonly kind: "resync-required"; readonly reason: "cursor-expired" | "history-gap" }
  | { readonly kind: "heartbeat" };
export interface EventSubscription {
  readonly ownerId: string;
  readonly eventTypes: readonly string[];
  readonly cursor?: string;
}
export interface EventStore {
  /** Must be invoked within the same database transaction as the domain mutation. */
  appendInTransaction(event: EventEnvelope, transaction: unknown): Promise<void>;
  replay(subscription: EventSubscription, limit: number): Promise<readonly EventEnvelope[]>;
}
export function assertEventEnvelope(event: EventEnvelope): void {
  if (!event.id || !event.type || !event.aggregateId || !event.scope.ownerId || !event.correlationId)
    throw new Error("Event identifiers and scope are required");
  if (!Number.isSafeInteger(event.version) || event.version < 1) throw new Error("Invalid event schema version");
  if (!Number.isSafeInteger(event.aggregateSequence) || event.aggregateSequence < 1) throw new Error("Invalid aggregate sequence");
  if (!Number.isFinite(Date.parse(event.recordedAt)) || !Number.isFinite(Date.parse(event.occurredAt)))
    throw new Error("Invalid event timestamp");
}
export function eventVisibleTo(event: EventEnvelope, subscription: EventSubscription): boolean {
  return (
    event.scope.ownerId === subscription.ownerId && (subscription.eventTypes.length === 0 || subscription.eventTypes.includes(event.type))
  );
}
