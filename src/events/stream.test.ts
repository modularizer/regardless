import { describe, expect, it } from "vitest";
import { openEventStream, type EventFeed } from "./stream.js";
import type { EventEnvelope, StreamFrame } from "./contracts.js";
const event: EventEnvelope = {
  id: "e1",
  type: "forecast.issued",
  version: 1,
  aggregateId: "a",
  aggregateSequence: 1,
  recordedAt: "2026-12-16T00:00:00Z",
  occurredAt: "2026-12-16T00:00:00Z",
  scope: { ownerId: "alice" },
  correlationId: "c",
  payload: {},
};
describe("stream replay", () => {
  it("subscribes before replay and deduplicates an overlapping live event", async () => {
    const frames: StreamFrame[] = [];
    let live: ((cursor: string, event: EventEnvelope) => void) | undefined;
    const feed: EventFeed = {
      subscribe: (callback) => {
        live = callback;
        return () => {
          live = undefined;
        };
      },
      replay: async () => {
        live?.("1", event);
        return [{ cursor: "1", event }];
      },
    };
    const close = await openEventStream(feed, { ownerId: "alice", eventTypes: [] }, (frame) => frames.push(frame));
    expect(frames.filter((frame) => frame.kind === "event")).toHaveLength(1);
    expect(frames.at(-1)?.kind).toBe("ready");
    close();
    expect(live).toBeUndefined();
  });
  it("filters cross-owner live events", async () => {
    const frames: StreamFrame[] = [];
    let live: ((cursor: string, event: EventEnvelope) => void) | undefined;
    const feed: EventFeed = {
      subscribe: (callback) => {
        live = callback;
        return () => {};
      },
      replay: async () => [],
    };
    await openEventStream(feed, { ownerId: "bob", eventTypes: [] }, (frame) => frames.push(frame));
    live?.("1", event);
    expect(frames.filter((frame) => frame.kind === "event")).toHaveLength(0);
  });
});
