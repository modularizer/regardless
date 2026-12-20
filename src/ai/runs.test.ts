import { describe, expect, it } from "vitest";
import { transitionRun, type AgentRun } from "./runs.js";
const run: AgentRun = { id: "r", ownerId: "u", providerId: "p", status: "queued", sequence: 0, updatedAt: "2026-01-01T00:00:00Z" };
describe("run transitions", () => {
  it("increments sequence on valid transitions", () => expect(transitionRun(run, "running", "2026-01-01T00:00:01Z").sequence).toBe(1));
  it("rejects fake completion", () =>
    expect(() => transitionRun(run, "succeeded", "2026-01-01T00:00:01Z")).toThrow("Invalid run transition"));
  it("does not restart cancelled runs", () => {
    const stopped = transitionRun(run, "cancelled", "2026-01-01T00:00:01Z");
    expect(() => transitionRun(stopped, "running", "2026-01-01T00:00:02Z")).toThrow();
  });
});
