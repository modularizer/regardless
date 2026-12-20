import { describe, expect, it, vi } from "vitest";
import { appendEvent, replayEvents } from "./postgres.js";
import type { EventEnvelope } from "./contracts.js";
const event: EventEnvelope = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "forecast.issued",
  version: 1,
  aggregateId: "forecast1",
  aggregateSequence: 1,
  scope: { ownerId: "alice" },
  correlationId: "c1",
  occurredAt: "2026-12-16T12:00:00Z",
  recordedAt: "2026-12-16T12:00:00Z",
  payload: { value: 2 },
};
describe("PostgreSQL event operations", () => {
  it("inserts event, outbox and wakeup on the supplied transaction", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await appendEvent({ query }, event);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0]?.[0]).toContain("INSERT INTO domain_events");
    expect(query.mock.calls[1]?.[0]).toContain("INSERT INTO event_outbox");
    expect(query.mock.calls[2]?.[0]).toContain("pg_notify");
  });
  it("replays only events for the owner after the cursor", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await replayEvents({ query }, "alice", "42");
    expect(query.mock.calls[0]?.[1]).toEqual(["alice", "42", 100]);
    expect(query.mock.calls[0]?.[0]).toContain("owner_id=$1");
  });
  it("rejects malformed cursors and unbounded replay", async () => {
    const query = vi.fn();
    await expect(replayEvents({ query }, "alice", "1 OR 1=1")).rejects.toThrow("cursor");
    await expect(replayEvents({ query }, "alice", "0", 10000)).rejects.toThrow("limit");
    expect(query).not.toHaveBeenCalled();
  });
});
