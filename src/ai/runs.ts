/** Domain state machine; a future PostgreSQL store must persist transitions atomically. */
export type RunStatus = "queued" | "running" | "waiting-approval" | "waiting-agent" | "paused" | "succeeded" | "failed" | "cancelled";
export interface AgentRun {
  readonly id: string;
  readonly ownerId: string;
  readonly providerId: string;
  readonly status: RunStatus;
  readonly sequence: number;
  readonly updatedAt: string;
}
const transitions: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: ["running", "cancelled"],
  running: ["waiting-approval", "waiting-agent", "paused", "succeeded", "failed", "cancelled"],
  "waiting-approval": ["running", "paused", "cancelled"],
  "waiting-agent": ["running", "paused", "cancelled"],
  paused: ["queued", "cancelled"],
  succeeded: [],
  failed: ["queued"],
  cancelled: [],
};
export function transitionRun(run: AgentRun, next: RunStatus, at: string): AgentRun {
  if (!transitions[run.status].includes(next)) {
    throw new Error(`Invalid run transition: ${run.status} -> ${next}`);
  }
  if (!Number.isFinite(Date.parse(at))) throw new Error("Invalid transition timestamp");
  return { ...run, status: next, sequence: run.sequence + 1, updatedAt: at };
}
