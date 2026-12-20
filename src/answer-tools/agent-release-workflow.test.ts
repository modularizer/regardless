import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentDeploymentEnabled,
  agentReleaseEnabled,
  createReleaseApproval,
  mergeAgentPullRequest,
  requestAgentDeployment,
} from "./agent-release-workflow.js";

const profileId = "alice",
  headSha = "a".repeat(40),
  tipSha = "b".repeat(40),
  mergedSha = "c".repeat(40),
  prNumber = 43;
const repo = { full_name: "owner/release-repo", default_branch: "main" };
const branch = "regardless-user/" + createHash("sha256").update(profileId).digest("hex").slice(0, 16);
const openPR = {
  number: prNumber,
  head: { ref: branch, sha: headSha, repo },
  base: { ref: "main", sha: tipSha, repo },
  state: "open",
  draft: false,
  mergeable: true,
  mergeable_state: "clean",
  merged: false,
};
const protection = {
  enforce_admins: { enabled: true },
  required_status_checks: { contexts: ["integration"], strict: true },
  required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true },
  allow_force_pushes: { enabled: false },
  allow_deletions: { enabled: false },
};
const workflow = "trusted owner-only workflow bytes",
  workflowSha = createHash("sha256").update(workflow).digest("hex");
const environment = {
  name: "production",
  deployment_branch_policy: { protected_branches: true },
  protection_rules: [{ type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User", reviewer: { id: 32 } }] }],
};
const merge = () => createReleaseApproval({ profileId, action: "merge", prNumber, expectedSha: headSha });
const deploy = () => createReleaseApproval({ profileId, action: "deploy", prNumber, expectedSha: mergedSha });
const configure = (values: Record<string, string>) =>
  Object.entries(values).forEach(([key, value]) => vi.stubEnv("REGARDLESS_AGENT_RELEASE_" + key, value));

function fixture(
  overrides: {
    pr?: object;
    policy?: object;
    branchTip?: string;
    secondTip?: string;
    file?: object;
    environment?: object;
    mergeStatus?: number;
  } = {},
) {
  const actions: { path: string; method: string; headers: Headers; body: unknown }[] = [];
  let reads = 0;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    expect(init?.redirect).toBe("error");
    const route = new URL(String(input));
    expect(route.origin).toBe("https://api.github.com");
    const path = (route.pathname + route.search).replace("/repos/owner/release-repo", "");
    actions.push({
      path,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if (!path) return Response.json(repo);
    if (path === "/branches/main")
      return Response.json({
        name: "main",
        protected: true,
        commit: { sha: reads++ && overrides.secondTip ? overrides.secondTip : (overrides.branchTip ?? tipSha) },
      });
    if (path === "/branches/main/protection") return Response.json(overrides.policy ?? protection);
    if (path === "/pulls/43") return Response.json(overrides.pr ?? openPR);
    if (path === "/pulls/43/merge") return Response.json({ merged: true, sha: mergedSha }, { status: overrides.mergeStatus ?? 200 });
    if (path === "/contents/.github/workflows/deploy.yml?ref=" + mergedSha)
      return Response.json(overrides.file ?? { type: "file", encoding: "base64", content: Buffer.from(workflow).toString("base64") });
    if (path === "/environments/production") return Response.json(overrides.environment ?? environment);
    if (path === "/actions/workflows/deploy.yml/dispatches") return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  return { fetcher, actions, writes: () => actions.filter((action) => action.method !== "GET") };
}

beforeEach(() =>
  configure({
    ENABLED: "1",
    REPO: "Owner/Release-Repo",
    BRANCH: "main",
    TOKEN: "github_merge_fixture",
    POLICY_TOKEN: "github_policy_fixture",
    WORKFLOW: "deploy.yml",
    WORKFLOW_SHA256: workflowSha,
    DEPLOY_TOKEN: "github_deploy_fixture",
    DEPLOY_ENVIRONMENT: "production",
  }),
);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("agent release approval", () => {
  it("is off unless explicitly enabled throughout", () => {
    configure({ ENABLED: "" });
    expect(agentReleaseEnabled()).toBe(false);
    expect(() => merge()).toThrow(/disabled/);
  });
  it("rejects action/profile mismatches, expired approvals and config changes before requesting GitHub", async () => {
    const { fetcher } = fixture(),
      approval = merge();
    expect(agentDeploymentEnabled()).toBe(true);
    await expect(requestAgentDeployment(profileId, approval, fetcher)).rejects.toMatchObject({ status: 403 });
    await expect(mergeAgentPullRequest("bob", approval, fetcher)).rejects.toMatchObject({ status: 403 });
    configure({ REPO: "owner/other" });
    await expect(mergeAgentPullRequest(profileId, approval, fetcher)).rejects.toMatchObject({ status: 403 });
    configure({ REPO: "owner/release-repo" });
    vi.useFakeTimers();
    vi.setSystemTime(new Date(approval.expiresAt));
    await expect(mergeAgentPullRequest(profileId, approval, fetcher)).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("agent release merge", () => {
  it("squashes the exact reviewed PR head, with no second use of the approval", async () => {
    const { fetcher, writes } = fixture(),
      approval = merge();
    const first = mergeAgentPullRequest(profileId, approval, fetcher);
    await expect(mergeAgentPullRequest(profileId, approval, fetcher)).rejects.toMatchObject({ status: 403 });
    await expect(first).resolves.toEqual({ status: "merged", sha: mergedSha, prNumber });
    expect(writes()).toEqual([
      { path: "/pulls/43/merge", method: "PUT", headers: expect.any(Headers), body: { merge_method: "squash", sha: headSha } },
    ]);
    expect(writes()[0]?.headers.get("Authorization")).toBe("Bearer github_merge_fixture");
  });
  it.each([
    { head: { ...openPR.head, ref: "someone-else" } },
    { head: { ...openPR.head, repo: { full_name: "fork/release-repo" } } },
    { head: { ...openPR.head, sha: mergedSha } },
    { base: { ...openPR.base, sha: mergedSha } },
    { mergeable_state: "behind" },
    { mergeable_state: "blocked" },
    { mergeable_state: "unknown" },
    { draft: true },
  ])("rejects changed/off-scope/not-ready PR %# without writing", async (patch) => {
    const { fetcher, writes } = fixture({ pr: { ...openPR, ...patch } });
    await expect(mergeAgentPullRequest(profileId, merge(), fetcher)).rejects.toMatchObject({ status: 409 });
    expect(writes()).toEqual([]);
  });
  it.each([
    { enforce_admins: { enabled: false } },
    { required_status_checks: { strict: true, contexts: [] } },
    { required_pull_request_reviews: { ...protection.required_pull_request_reviews, bypass_pull_request_allowances: { apps: [1] } } },
    { required_pull_request_reviews: { ...protection.required_pull_request_reviews, dismiss_stale_reviews: false } },
  ])("fails closed if branch protection would allow bypass %#", async (patch) => {
    const { fetcher, writes } = fixture({ policy: { ...protection, ...patch } });
    await expect(mergeAgentPullRequest(profileId, merge(), fetcher)).rejects.toMatchObject({ status: 409 });
    expect(writes()).toEqual([]);
  });
  it("never retries against GitHub's own SHA race / policy refusal", async () => {
    const { fetcher, writes } = fixture({ mergeStatus: 409 });
    await expect(mergeAgentPullRequest(profileId, merge(), fetcher)).rejects.toMatchObject({ status: 409 });
    expect(writes()).toHaveLength(1);
  });
});

describe("agent deployment request", () => {
  const pr = { ...openPR, state: "closed", merged: true, merge_commit_sha: mergedSha };
  it("dispatches the fixed workflow for the exact merged SHA using a separate token", async () => {
    const { fetcher, writes } = fixture({ pr, branchTip: mergedSha });
    await expect(requestAgentDeployment(profileId, deploy(), fetcher)).resolves.toEqual({ status: "requested", sha: mergedSha, prNumber });
    expect(writes()).toEqual([
      {
        path: "/actions/workflows/deploy.yml/dispatches",
        method: "POST",
        headers: expect.any(Headers),
        body: { ref: "main", inputs: { expected_sha: mergedSha } },
      },
    ]);
    expect(writes()[0]?.headers.get("Authorization")).toBe("Bearer github_deploy_fixture");
  });
  it.each([
    { branchTip: headSha },
    { secondTip: tipSha },
    { pr: { ...pr, merge_commit_sha: headSha } },
    { file: { type: "file", encoding: "base64", content: Buffer.from("unexpected change").toString("base64") } },
    { environment: { ...environment, protection_rules: [] } },
    { environment: { ...environment, protection_rules: [{ ...environment.protection_rules[0], prevent_self_review: false }] } },
  ])("blocks a stale or insufficiently protected deployment %#", async (patch) => {
    const { fetcher, writes } = fixture({ pr, branchTip: mergedSha, ...patch });
    await expect(requestAgentDeployment(profileId, deploy(), fetcher)).rejects.toMatchObject({ status: 409 });
    expect(writes()).toEqual([]);
  });
  it("does not enable dispatch with the same merge and deploy credential", () => {
    configure({ DEPLOY_TOKEN: "github_merge_fixture" });
    expect(agentReleaseEnabled()).toBe(true);
    expect(agentDeploymentEnabled()).toBe(false);
    expect(() => deploy()).toThrow(/disabled/);
  });
});
