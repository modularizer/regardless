import { expect, it } from "vitest";
import { createHostMonitor } from "./host-monitor.js";

it("records bounded host counts under fixed categories and does not keep raw route data", () => {
  const monitor = createHostMonitor(),
    t = Date.parse("2026-12-16T17:00:00Z");
  monitor.observeRequest({ method: "GET", pathname: "/agentTool?token=private-query", status: 200, durationMs: 50, agentId: "claude" }, t);
  monitor.observeRequest(
    { method: "GET", pathname: "/agentBoardComponent/private-board-id", status: 403, durationMs: 20, agentId: "claude" },
    t + 1_000,
  );
  monitor.observeRequest({ method: "GET", pathname: "/getPersonalWeather", status: 503, durationMs: 100 }, t + 2_000);
  monitor.observeRequest(
    { method: "POST", pathname: "/arbitrary/PROMPT-SHOULD-NOT-APPEAR", status: 404, durationMs: 10, agentId: "Bearer not-an-id" },
    t + 3_000,
  );
  const response = monitor.snapshot(t + 3_000);
  expect(response.traffic).toMatchObject({ windowMinutes: 60, requests: 4, clientErrors: 2, serverErrors: 1, averageDurationMs: 45 });
  expect(response.traffic.routes).toContainEqual({ route: "Agent tools", requests: 2, clientErrors: 1, serverErrors: 0 });
  expect(response.agents.active).toEqual([{ id: "claude", lastSeen: new Date(t + 1_000).toISOString(), requests: 2 }]);
  expect(JSON.stringify(response)).not.toMatch(/private-query|private-board-id|PROMPT-SHOULD-NOT-APPEAR|Bearer/);
  expect(monitor.snapshot(t + 600_000).agents.active[0]?.requests).toBe(1);
  expect(monitor.snapshot(t + 601_000).agents.active).toEqual([]);
  expect(monitor.snapshot(t + 3_601_000).traffic.requests).toBe(2);
});

it("retains only allowlisted action metadata and the latest 48 actions for an hour", () => {
  const monitor = createHostMonitor(),
    t = Date.parse("2026-12-16T17:00:00Z");
  for (let i = 0; i < 50; i++) monitor.observeAction({ agentId: "muse", action: "draft-pr", state: "succeeded" }, t + i);
  monitor.observeAction(
    { agentId: "claude", action: "raw file contents", state: "authentication secret", profileId: "other secret" },
    t + 100,
  );
  monitor.observeAction({ agentId: "muse", action: "pair-agent", state: "succeeded", profileId: "self-hosted" }, t + 110);
  const actions = monitor.snapshot(t + 110).recentActions;
  expect(actions).toHaveLength(48);
  expect(actions[0]).toMatchObject({ agentId: "muse", action: "pair-agent", state: "succeeded", profileId: "self-hosted" });
  expect(actions[1]).toEqual({ agentId: "claude", action: "other", state: "other", at: new Date(t + 100).toISOString() });
  expect(JSON.stringify(actions)).not.toMatch(/secret|file contents/);
  expect(monitor.snapshot(t + 3_601_000).recentActions).toEqual([]);
});
