/** Owner-authorized release actions only. This module does not grant owner privileges. */
import { createHash, randomBytes } from "node:crypto";

export class AgentReleaseError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "AgentReleaseError";
  }
}

type ReleaseAction = "merge" | "deploy";
type Settings = {
  repo: string;
  branch: string;
  mergeToken: string;
  policyToken: string;
  deploy?: { workflow: string; workflowHash: string; environment: string; token: string };
};
type ReleaseScope = {
  profileId: string;
  action: ReleaseAction;
  prNumber: number;
  expectedSha: string;
  settingsId: string;
  expires: number;
};

const ttlMs = 10 * 60_000;
const approvals = new Map<string, ReleaseScope>();
const shaPattern = /^[a-f0-9]{40}$/;
const boundedName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const tokenPattern = /^[a-zA-Z0-9_-]{12,255}$/;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const env = (key: string) => process.env["REGARDLESS_AGENT_RELEASE_" + key]?.trim() ?? "";
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};

function settings(): Settings | undefined {
  if (env("ENABLED") !== "1") return undefined;
  const repo = env("REPO"),
    branch = env("BRANCH"),
    mergeToken = env("TOKEN"),
    policyToken = env("POLICY_TOKEN") || mergeToken;
  if (
    repo.split("/").length !== 2 ||
    repo.split("/").some((x) => !boundedName.test(x)) ||
    !boundedName.test(branch) ||
    !tokenPattern.test(mergeToken) ||
    !tokenPattern.test(policyToken)
  )
    return undefined;
  const workflow = env("WORKFLOW"),
    workflowHash = env("WORKFLOW_SHA256"),
    environment = env("DEPLOY_ENVIRONMENT"),
    token = env("DEPLOY_TOKEN");
  const deploy =
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,69}\.ya?ml$/.test(workflow) &&
    /^[a-f0-9]{64}$/.test(workflowHash) &&
    boundedName.test(environment) &&
    tokenPattern.test(token) &&
    token !== mergeToken &&
    token !== policyToken
      ? { workflow, workflowHash, environment, token }
      : undefined;
  return { repo: repo.toLowerCase(), branch, mergeToken, policyToken, ...(deploy ? { deploy } : {}) };
}

export function agentReleaseEnabled(): boolean {
  return !!settings();
}
export function agentDeploymentEnabled(): boolean {
  return !!settings()?.deploy;
}

function requireSettings(action: ReleaseAction): Settings {
  const value = settings();
  if (!value || (action === "deploy" && !value.deploy)) throw new AgentReleaseError("This release action is disabled on this host.", 503);
  return value;
}

function scopeSettingsId(config: Settings, action: ReleaseAction): string {
  const { workflow, workflowHash, environment } = config.deploy ?? {};
  return hash(
    JSON.stringify(action === "deploy" ? [config.repo, config.branch, workflow, workflowHash, environment] : [config.repo, config.branch]),
  );
}

/** Invoke only after authenticating the owner and presenting the exact profile, action, PR, and SHA for approval. */
export function createReleaseApproval(input: unknown): { approvalToken: string; expiresAt: string } {
  const { action, profileId, prNumber, expectedSha } = record(input);
  if (
    (action !== "merge" && action !== "deploy") ||
    typeof profileId !== "string" ||
    !profileId.trim() ||
    profileId.length > 200 ||
    typeof prNumber !== "number" ||
    !Number.isSafeInteger(prNumber) ||
    prNumber < 1 ||
    typeof expectedSha !== "string" ||
    !shaPattern.test(expectedSha)
  )
    throw new AgentReleaseError("Provide the profile, action, pull request number, and full approved commit SHA.");
  const config = requireSettings(action);
  const now = Date.now();
  for (const [key, scope] of approvals) if (scope.expires <= now) approvals.delete(key);
  if (approvals.size >= 200) throw new AgentReleaseError("Too many outstanding release approvals.", 429);
  const approvalToken = randomBytes(32).toString("base64url"),
    expires = now + ttlMs;
  approvals.set(hash(approvalToken), { action, profileId, prNumber, expectedSha, expires, settingsId: scopeSettingsId(config, action) });
  return { approvalToken, expiresAt: new Date(expires).toISOString() };
}

function takeApproval(profileId: string, input: unknown, action: ReleaseAction, config: Settings): ReleaseScope {
  const { approvalToken } = record(input);
  if (typeof approvalToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(approvalToken))
    throw new AgentReleaseError("A fresh owner release approval is required.", 403);
  const key = hash(approvalToken),
    scope = approvals.get(key);
  if (
    !scope ||
    scope.expires <= Date.now() ||
    scope.action !== action ||
    scope.profileId !== profileId ||
    scope.settingsId !== scopeSettingsId(config, action)
  )
    throw new AgentReleaseError("This owner release approval is not valid for this action.", 403);
  // Consume before the first await. After an uncertain network result, the owner must verify GitHub and approve again.
  approvals.delete(key);
  return scope;
}

class GitHub {
  constructor(
    private readonly config: Settings,
    private readonly fetcher: typeof fetch,
  ) {}
  async call(path: string, token: string, method = "GET", body?: unknown): Promise<unknown> {
    let response: Response;
    const signal = AbortSignal.timeout(8000);
    try {
      response = await this.fetcher(`https://api.github.com/repos/${this.config.repo}${path}`, {
        redirect: "error",
        method,
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + token,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new AgentReleaseError("GitHub could not be reached. Check GitHub before retrying a release action.", 502);
    }
    if (!response.ok || response.redirected) {
      void response.body?.cancel().catch(() => {});
      throw new AgentReleaseError(
        "GitHub refused the release request or policy check. No bypass was attempted.",
        [403, 404, 405, 409, 422].includes(response.status) && !response.redirected ? 409 : 502,
      );
    }
    if (response.status === 204) return undefined;
    const limit = 512_000;
    const reader = response.body?.getReader(),
      decoder = new TextDecoder("utf-8", { fatal: true });
    if (!reader) throw new AgentReleaseError("GitHub returned an invalid release response.", 502);
    let size = 0,
      output = "";
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) return JSON.parse(output + decoder.decode());
        size += part.value.byteLength;
        if (size > limit) throw new Error("Oversize result");
        output += decoder.decode(part.value, { stream: true });
      }
    } catch {
      throw new AgentReleaseError("GitHub returned an invalid release response.", 502);
    } finally {
      void reader.cancel().catch(() => {});
    }
  }
}

function notReady(message: string): never {
  throw new AgentReleaseError(message, 409);
}
function repoName(value: unknown): string {
  const { full_name } = record(value);
  return typeof full_name === "string" ? full_name.toLowerCase() : "";
}
function validPR(config: Settings, scope: ReleaseScope, pr: Record<string, unknown>) {
  const head = record(pr.head),
    base = record(pr.base);
  const expectedBranch = `regardless-user/${hash(scope.profileId).slice(0, 16)}`;
  if (
    pr.number !== scope.prNumber ||
    head.ref !== expectedBranch ||
    repoName(head.repo) !== config.repo ||
    base.ref !== config.branch ||
    repoName(base.repo) !== config.repo
  )
    notReady("The pull request is not from this agent profile into the configured release branch.");
  return head;
}

function hasNoBypass(input: unknown): boolean {
  if (input === undefined || input === null) return true;
  if (typeof input !== "object" || Array.isArray(input)) return false;
  const value = record(input);
  return (
    Object.keys(value).every((key) => ["users", "teams", "apps"].includes(key)) &&
    Object.values(value).every((list) => Array.isArray(list) && !list.length)
  );
}

async function requireProtectedBranch(gh: GitHub, config: Settings): Promise<string> {
  const branchPath = "/branches/" + encodeURIComponent(config.branch);
  const [repo, branch, protection] = await Promise.all([
    gh.call("", config.policyToken),
    gh.call(branchPath, config.policyToken),
    gh.call(branchPath + "/protection", config.policyToken),
  ]).then((values) => values.map(record));
  const commit = record(branch?.commit).sha;
  if (
    repoName(repo) !== config.repo ||
    repo?.default_branch !== config.branch ||
    branch?.name !== config.branch ||
    branch.protected !== true ||
    typeof commit !== "string" ||
    !shaPattern.test(commit)
  )
    return notReady("The configured GitHub default branch is not protected.");
  const checks = record(protection?.required_status_checks),
    review = record(protection?.required_pull_request_reviews);
  const hasCheck =
    (Array.isArray(checks.contexts) && checks.contexts.some((context) => typeof context === "string" && !!context.trim())) ||
    (Array.isArray(checks.checks) &&
      checks.checks.some((row) => {
        const { context } = record(row);
        return typeof context === "string" && !!context.trim();
      }));
  if (
    record(protection?.enforce_admins).enabled !== true ||
    checks.strict !== true ||
    !hasCheck ||
    typeof review.required_approving_review_count !== "number" ||
    review.required_approving_review_count < 1 ||
    review.dismiss_stale_reviews !== true ||
    !hasNoBypass(review.bypass_pull_request_allowances) ||
    record(protection?.allow_force_pushes).enabled === true ||
    record(protection?.allow_deletions).enabled === true
  )
    return notReady("The default branch must enforce reviews, stale-approval dismissal, up-to-date required checks, and no bypass.");
  return commit;
}

export async function mergeAgentPullRequest(profileId: string, input: unknown, fetchImpl: typeof fetch = fetch) {
  const config = requireSettings("merge"),
    scope = takeApproval(profileId, input, "merge", config);
  const gh = new GitHub(config, fetchImpl),
    path = "/pulls/" + scope.prNumber;
  const tip = await requireProtectedBranch(gh, config);
  const pr = record(await gh.call(path, config.mergeToken));
  const head = validPR(config, scope, pr);
  if (
    pr.state !== "open" ||
    pr.draft !== false ||
    pr.mergeable !== true ||
    pr.mergeable_state !== "clean" ||
    head.sha !== scope.expectedSha ||
    record(pr.base).sha !== tip
  )
    notReady("The approved PR head is no longer current, up to date, and ready to merge.");
  // GitHub performs the protected merge and atomically compares the approved PR head SHA.
  const result = record(await gh.call(path + "/merge", config.mergeToken, "PUT", { merge_method: "squash", sha: scope.expectedSha }));
  if (result.merged !== true || typeof result.sha !== "string" || !shaPattern.test(result.sha))
    throw new AgentReleaseError("GitHub did not confirm the merge. Check the pull request before retrying.", 502);
  return { status: "merged" as const, prNumber: scope.prNumber, sha: result.sha };
}

export async function requestAgentDeployment(profileId: string, input: unknown, fetchImpl: typeof fetch = fetch) {
  const config = requireSettings("deploy"),
    deploy = config.deploy!,
    scope = takeApproval(profileId, input, "deploy", config);
  const gh = new GitHub(config, fetchImpl);
  const tip = await requireProtectedBranch(gh, config);
  if (tip !== scope.expectedSha) notReady("The approved merge is no longer the tip of the default branch.");
  const pr = record(await gh.call("/pulls/" + scope.prNumber, config.mergeToken));
  validPR(config, scope, pr);
  if (pr.state !== "closed" || pr.merged !== true || pr.merge_commit_sha !== scope.expectedSha)
    notReady("The approved deployment does not match the merge commit from this pull request.");
  const [file, environment] = await Promise.all([
    gh.call("/contents/.github/workflows/" + encodeURIComponent(deploy.workflow) + "?ref=" + scope.expectedSha, config.mergeToken),
    gh.call("/environments/" + encodeURIComponent(deploy.environment), deploy.token),
  ]).then((values) => values.map(record));
  const content = file?.content;
  if (
    file?.type !== "file" ||
    file.encoding !== "base64" ||
    typeof content !== "string" ||
    hash(Buffer.from(content, "base64")) !== deploy.workflowHash
  )
    notReady("The configured deployment workflow does not match the owner-pinned trusted workflow.");
  const rules = Array.isArray(environment?.protection_rules) ? environment.protection_rules.map(record) : [];
  if (
    environment?.name !== deploy.environment ||
    record(environment.deployment_branch_policy).protected_branches !== true ||
    !rules.some(
      (rule) =>
        rule.type === "required_reviewers" &&
        rule.prevent_self_review === true &&
        Array.isArray(rule.reviewers) &&
        rule.reviewers.length > 0,
    )
  )
    notReady("The GitHub deployment environment must limit deployments to protected branches and require independent approval.");
  const latest = record(await gh.call("/branches/" + encodeURIComponent(config.branch), config.policyToken));
  if (latest.protected !== true || record(latest.commit).sha !== scope.expectedSha) notReady("The release branch changed before dispatch.");
  // GitHub dispatch accepts a branch ref, not a SHA. The owner-pinned workflow must check expected_sha against
  // its event SHA, check out that exact commit, and use the verified Environment before accessing deploy credentials.
  const result = await gh.call("/actions/workflows/" + encodeURIComponent(deploy.workflow) + "/dispatches", deploy.token, "POST", {
    ref: config.branch,
    inputs: { expected_sha: scope.expectedSha },
  });
  if (result !== undefined)
    throw new AgentReleaseError("GitHub did not confirm the deployment request. Check Actions before retrying.", 502);
  return { status: "requested" as const, prNumber: scope.prNumber, sha: scope.expectedSha };
}
