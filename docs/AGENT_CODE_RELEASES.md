# Authenticated agents: branches and releases

This workflow is optional. Regardless never runs an agent's code on the app host, gives it a shell, exposes credentials, or lets it change CI or deployment configuration. Live [Home preferences](PERSONAL_HOME.md) do not use this workflow.

## Who can act

Configure `REGARDLESS_AGENT_CREDENTIALS` in the private server environment as JSON
`[{"id":"example-agent","sha256":"<hex SHA-256 of its random base64url token>"}]`.
Use independent, randomly generated tokens, preferably 32 random bytes or more.
Configure the same registry on the app and gateway. Give each agent only its own bearer
token through its secret store. Remove the entry and restart both services to revoke it.
No token is returned by the API. The older shared `REGARDLESS_AGENT_TOKEN` still works
for existing tools, but not for code changes or release operations. A malformed named
registry fails closed. Cloudflare Access, if used, is a separate network layer; give
each remote agent a separate Access service token too.

A named agent needs the selected user's active browser pairing key in addition to
its bearer token. Use `X-Regardless-Board-ID` and `X-Regardless-Board-Key` with MCP.
The same bearer alone cannot access code release tools. The owner of a browser profile
does not nominate a different target profile through tool input.

## Branch and draft PR

Set `REGARDLESS_CODE_REPOSITORY=owner/repo` and a repository-scoped
`REGARDLESS_CODE_TOKEN` with Contents and Pull Requests write, **without admin,
workflow write or branch-protection bypass**. Make this a repository you control.
An active ruleset must block branch deletion and force-pushes in the `regardless-user/*` namespace, even before the first branch is created. Do not give these credentials ruleset bypass privileges. Restrict other writers.
Enable only CI that runs in an isolated, unprivileged environment for these branches.
Never deploy from a user branch or give branch/PR builds production secrets.

1. `inspect_code_branch` with `{"paths":["public/ask.css"]}` returns the branch tip and per-file blob SHA. The one branch per paired profile is derived server-side from its ID.
2. `edit_code_branch` takes `expectedTip`, a short `summary`, and a bounded list of `{path,expectedSha,find,replace}`. Only existing, ordinary text source files in allowed `src/` and `public/` paths can change, with one exact match per file. No deletion, binaries, symlinks, secrets, workflows, or automatic ref force. The server rechecks the head and GitHub still enforces the non-forced update; branch rules are required because GitHub REST does not offer a compare-and-swap ref update.
3. `open_code_draft_pr` takes `expectedTip`, `title`, and `body`, and opens or updates an eligible draft PR. Review the diff and mark it ready on GitHub.

## Merge and deploy

Configure `REGARDLESS_AGENT_RELEASE_ENABLED=1`, `REGARDLESS_AGENT_RELEASE_REPO`,
`REGARDLESS_AGENT_RELEASE_BRANCH` (the real default branch), and
`REGARDLESS_AGENT_RELEASE_TOKEN`. Use a separate scoped merge credential without
bypass. Provide `REGARDLESS_AGENT_RELEASE_POLICY_TOKEN` with Administration read
if the merge credential cannot inspect protection. The branch must enforce
required up-to-date checks, PR review, stale approval dismissal and no bypass,
including for admins. Unsupported or unreadable rules fail closed.

The agent calls `request_code_release` with `{action:"merge",prNumber,expectedSha}`.
Review that exact PR and head commit at **AI tools → Host dashboard → Release review**
on the enrolled local admin browser. Keep the paired Ask tab open while reviewing in a separate tab. Approve once. The same named agent and paired
profile call `execute_approved_release` with the request ID. GitHub conditionally
squash-merges only that still-ready, approved head. Review approvals expire and
are not replayed after an uncertain result; check GitHub before creating a new request.

Deployment also needs a separate `REGARDLESS_AGENT_RELEASE_DEPLOY_TOKEN`, an
owner-pinned `REGARDLESS_AGENT_RELEASE_WORKFLOW` filename and its
`REGARDLESS_AGENT_RELEASE_WORKFLOW_SHA256`, and
`REGARDLESS_AGENT_RELEASE_DEPLOY_ENVIRONMENT`. The pinned workflow must take an
`expected_sha` dispatch input, fail unless it is the actual event SHA, check out
and deploy that exact commit, and obtain production credentials only through the
independently reviewed protected environment. Limit changes to the trusted workflow
through your repository protection. The service checks the protected default tip,
the merged PR, the workflow checksum and protection rules before dispatch. The
host approves a separate `action:"deploy"` request for the **squash commit SHA**.
A dispatch reports **requested**, not deployed; GitHub Actions is authoritative.

This repo does not contain or provision your production deployment workflow or
any credentials. The host dashboard is local-admin-only, keeps an in-memory hour
of counts and action summaries, and does not log prompts, payloads or tokens.
“Active” means a verified agent used the service in the last ten minutes.
