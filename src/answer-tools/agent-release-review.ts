/** The admin confirms the exact action in the local browser. Approval never travels in a chatbot prompt. */
import { randomUUID } from "node:crypto";
import { personalOwner } from "../storage/personal-scope.js";
import {
  AgentReleaseError,
  agentDeploymentEnabled,
  agentReleaseEnabled,
  createReleaseApproval,
  mergeAgentPullRequest,
  requestAgentDeployment,
} from "./agent-release-workflow.js";

const lifetime = 15 * 60_000;
type Action = "merge" | "deploy";
type RequestState = "pending" | "approved" | "running" | "rejected" | "completed" | "failed";
type Review = {
  id: string;
  agentId: string;
  profileId: string;
  action: Action;
  prNumber: number;
  expectedSha: string;
  createdAt: string;
  expiresAt: string;
  phase: RequestState;
  approval?: string;
  outcome?: unknown;
};
const queue = new Map<string, Review>();
function record(v: unknown, keys: readonly string[]) {
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).length !== keys.length ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    throw new AgentReleaseError("Malformed release request.");
  return v as Record<string, unknown>;
}
function visible(item: Review) {
  const { approval: _approval, ...detail } = item;
  const repo = process.env.REGARDLESS_AGENT_RELEASE_REPO;
  return {
    ...detail,
    ...(repo && /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo)
      ? { pullRequestUrl: "https://github.com/" + repo + "/pull/" + item.prNumber }
      : {}),
  };
}
function prune(now: number) {
  for (const [id, item] of queue) if (item.phase !== "running" && Date.parse(item.expiresAt) <= now) queue.delete(id);
}
export function listReleaseReviews() {
  prune(Date.now());
  return { items: [...queue.values()].reverse().map(visible) };
}
export function proposeAgentRelease(agentId: string, input: unknown) {
  const { action, prNumber, expectedSha } = record(input, ["action", "prNumber", "expectedSha"]);
  if (
    (action !== "merge" && action !== "deploy") ||
    typeof prNumber !== "number" ||
    !Number.isSafeInteger(prNumber) ||
    prNumber < 1 ||
    typeof expectedSha !== "string" ||
    !/^[0-9a-f]{40}$/.test(expectedSha)
  )
    throw new AgentReleaseError("Choose an action, pull request and full commit SHA.");
  if (!agentReleaseEnabled() || (action === "deploy" && !agentDeploymentEnabled()))
    throw new AgentReleaseError("This release action is not configured.", 503);
  const owner = personalOwner(),
    now = Date.now();
  prune(now);
  const prior = [...queue.values()].find(
    (r) =>
      r.agentId === agentId &&
      r.profileId === owner &&
      r.action === action &&
      r.expectedSha === expectedSha &&
      r.prNumber === prNumber &&
      (r.phase === "pending" || r.phase === "approved" || r.phase === "running" || r.phase === "completed"),
  );
  if (prior) return visible(prior);
  if (queue.size >= 100 || [...queue.values()].filter((r) => r.agentId === agentId && r.phase === "pending").length >= 5)
    throw new AgentReleaseError("Too many release requests are awaiting review.", 429);
  const item: Review = {
    id: randomUUID(),
    action,
    agentId,
    profileId: owner,
    prNumber,
    expectedSha,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + lifetime).toISOString(),
    phase: "pending",
  };
  queue.set(item.id, item);
  return visible(item);
}
export function decideReleaseReview(input: unknown) {
  const { id, approve } = record(input, ["id", "approve"]);
  prune(Date.now());
  const item = typeof id === "string" ? queue.get(id) : undefined;
  if (!item || item.phase !== "pending" || typeof approve !== "boolean")
    throw new AgentReleaseError("This request is no longer waiting for review.", 409);
  if (approve) {
    const approval = createReleaseApproval({
      action: item.action,
      profileId: item.profileId,
      prNumber: item.prNumber,
      expectedSha: item.expectedSha,
    });
    item.approval = approval.approvalToken;
    item.expiresAt = approval.expiresAt;
    item.phase = "approved";
  } else item.phase = "rejected";
  return visible(item);
}
export async function executeAgentRelease(agentId: string, input: unknown) {
  const { id } = record(input, ["id"]);
  prune(Date.now());
  const item = typeof id === "string" ? queue.get(id) : undefined;
  if (!item || item.agentId !== agentId || item.profileId !== personalOwner())
    throw new AgentReleaseError("Release request not found for this paired agent.", 404);
  if (item.phase === "pending" || item.phase === "rejected" || item.phase === "completed" || item.phase === "running") return visible(item);
  if (item.phase !== "approved" || !item.approval)
    throw new AgentReleaseError("Verify any prior attempt on GitHub and request a new approval.", 409);
  const approvalToken = item.approval;
  delete item.approval;
  item.phase = "running";
  try {
    item.outcome = await (item.action === "merge"
      ? mergeAgentPullRequest(item.profileId, { approvalToken })
      : requestAgentDeployment(item.profileId, { approvalToken }));
    item.phase = "completed";
    return visible(item);
  } catch (e) {
    item.phase = "failed";
    throw e;
  }
}
