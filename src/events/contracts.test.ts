import { describe, expect, it } from "vitest";
import { assertEventEnvelope, eventVisibleTo, type EventEnvelope } from "./contracts.js";
const event: EventEnvelope = {
  id: "evt1",
  type: "agent.run.progress",
  version: 1,
  aggregateId: "run1",
  aggregateSequence: 1,
  recordedAt: "2026-12-16T12:00:00Z",
  occurredAt: "2026-12-16T12:00:00Z",
  scope: { ownerId: "alice" },
  correlationId: "run1",
  payload: { progress: 1 },
};
describe("event contracts", () => {
  it("validates a well-formed event", () => expect(() => assertEventEnvelope(event)).not.toThrow());
  it("rejects missing scope", () => expect(() => assertEventEnvelope({ ...event, scope: { ownerId: "" } })).toThrow());
  it("rejects invalid sequences", () => expect(() => assertEventEnvelope({ ...event, aggregateSequence: 0 })).toThrow());
  it("prevents cross-owner delivery", () => expect(eventVisibleTo(event, { ownerId: "bob", eventTypes: [] })).toBe(false));
  it("filters event types", () => expect(eventVisibleTo(event, { ownerId: "alice", eventTypes: ["forecast.issued"] })).toBe(false));
  it("allows an authorized subscription", () =>
    expect(eventVisibleTo(event, { ownerId: "alice", eventTypes: ["agent.run.progress"] })).toBe(true));
});
