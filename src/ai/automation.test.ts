import { describe, expect, it } from "vitest";
import { validatePolicy } from "./automation.js";
const base = { maxSteps: 64, maxWallSeconds: 3600, maxCostUsd: 0, maxConcurrentRuns: 1, allowedTools: [], requireApprovalForWrites: true };
describe("automation budgets", () => {
  it("accepts bounded policies", () => expect(() => validatePolicy(base)).not.toThrow());
  it("rejects unlimited step counts", () => expect(() => validatePolicy({ ...base, maxSteps: Infinity })).toThrow());
  it("rejects negative cost", () => expect(() => validatePolicy({ ...base, maxCostUsd: -1 })).toThrow());
});
