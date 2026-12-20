/** Durable automation specification, not an active scheduler. */
export type AutomationTrigger =
  | { readonly kind: "once"; readonly at: string }
  | { readonly kind: "interval"; readonly everySeconds: number }
  | { readonly kind: "cron"; readonly expression: string; readonly timezone: string }
  | { readonly kind: "forecast-event"; readonly providerId?: string; readonly event: "new-issue" | "material-change" };
export interface AutomationPolicy {
  readonly maxSteps: number;
  readonly maxWallSeconds: number;
  readonly maxCostUsd: number;
  readonly maxConcurrentRuns: number;
  readonly allowedTools: readonly string[];
  readonly requireApprovalForWrites: boolean;
}
export interface AgentAutomation {
  readonly id: string;
  readonly ownerId: string;
  readonly enabled: boolean;
  readonly prompt: string;
  readonly providerId: string;
  readonly trigger: AutomationTrigger;
  readonly policy: AutomationPolicy;
}
export function validatePolicy(policy: AutomationPolicy): void {
  for (const [key, value] of Object.entries({
    maxSteps: policy.maxSteps,
    maxWallSeconds: policy.maxWallSeconds,
    maxCostUsd: policy.maxCostUsd,
    maxConcurrentRuns: policy.maxConcurrentRuns,
  })) {
    if (!Number.isFinite(value) || value < 0 || (key !== "maxCostUsd" && (!Number.isInteger(value) || value === 0)))
      throw new Error(`Invalid automation budget: ${key}`);
  }
}
