/** Transport-neutral push stream: initial replay followed by live event delivery. */
import { eventVisibleTo, type EventEnvelope, type EventSubscription, type StreamFrame } from "./contracts.js";

export interface EventFeed {
  /** Subscribe before replay to avoid missing events between snapshot and live delivery. */
  subscribe(onEvent: (cursor: string, event: EventEnvelope) => void): () => void;
  replay(subscription: EventSubscription, cursor: string): Promise<readonly { cursor: string; event: EventEnvelope }[]>;
}

/** A gateway must authenticate the owner before creating this subscription. */
export async function openEventStream(
  feed: EventFeed,
  subscription: EventSubscription,
  onFrame: (frame: StreamFrame) => void,
): Promise<() => void> {
  if (!subscription.ownerId) throw new Error("Authenticated owner required");
  let replaying = true;
  let lastCursor = subscription.cursor ?? "0";
  const seen = new Set<string>();
  const pending: { cursor: string; event: EventEnvelope }[] = [];
  const deliver = (cursor: string, event: EventEnvelope): void => {
    if (seen.has(event.id) || BigInt(cursor) <= BigInt(lastCursor)) return;
    seen.add(event.id);
    if (eventVisibleTo(event, subscription)) onFrame({ kind: "event", cursor, event });
    lastCursor = cursor;
  };
  const unsubscribe = feed.subscribe((cursor, event) => {
    if (replaying) pending.push({ cursor, event });
    else deliver(cursor, event);
  });
  try {
    const history = await feed.replay(subscription, subscription.cursor ?? "0");
    // Deduplicate events that arrived through both replay and live delivery.
    for (const item of [...history, ...pending].sort((a, b) => {
      const left = BigInt(a.cursor);
      const right = BigInt(b.cursor);
      return left < right ? -1 : left > right ? 1 : 0;
    })) {
      deliver(item.cursor, item.event);
    }
    replaying = false;
    onFrame({ kind: "ready", cursor: lastCursor });
    return unsubscribe;
  } catch (error) {
    unsubscribe();
    throw error;
  }
}
