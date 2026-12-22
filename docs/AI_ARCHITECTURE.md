# Universal AI integration and durable autonomous work

## Goal
Regardless must be usable with installed agent CLIs (Claude Code, Codex and future agents), hosted model APIs, self-hosted models, remote agents over MCP, and a first-party browser chat. No provider should be required. Browser chat is a client of the same durable runtime, not a separate model implementation. **Support means extensible contracts and honest capability negotiation, not a claim that every adapter exists today.**

## Reference implementations
- [PygForge agentbridge](https://github.com/modularizer/pygforge/blob/main/src/agentbridge/agents.py): provider-neutral discovery and sessions; installed vs hosted tools.
- [PygForge agent connector](https://github.com/modularizer/pygforge/blob/main/src/pygforge/agent_connector.py): worker running on the user's authenticated machine consumes queued jobs; server need not hold CLI credentials.
- [PygForge live delivery](https://github.com/modularizer/pygforge/blob/main/src/agentbridge/README.md): steer running sessions when supported; otherwise explicitly queue follow-up.
- [PygForge workflow executor](https://github.com/modularizer/pygforge/blob/main/src/pygforge/workflow_executor.py): persist transitions, bounded retries, cancellation, verified resume.
- [PygForge coordination](https://github.com/modularizer/pygforge/blob/main/src/pygforge/agent_coordination.py): multi-agent handoffs, revision ownership, shared budgets.
- [dbug assistant runtime](https://github.com/modularizer/dbug/blob/master/packages/core/src/assistant/assistant_chat.runtime.ts): provider selection, turn progress journal, Plat operations.
- [dbug assistant safety](https://github.com/modularizer/dbug/blob/master/packages/core/src/assistant/assistant_chat.service.ts): read vs write, scope and human approval.

These are design references, not copied implementations. Inspect their current contracts before implementing a provider.

## Architecture
1. **Agent adapter registry**: discovers installed/hosted/remote providers, authenticates in provider-specific environments, reports capabilities, opens resumable sessions where supported. Adapters normalize events and tool calls; never fabricate thinking traces or claim native resume if unsupported.
2. **Durable orchestration service**: PostgreSQL-backed runs, turns, events, checkpoints, tasks, leases, worker heartbeats, approvals, artifacts, budgets and triggers. Every transition persists before the next action. Restart recovery must detect stale leases and avoid duplicate side effects.
3. **Remote connector**: an optional user-run worker on a machine where a CLI is installed and signed in. It claims jobs securely and streams progress; secrets never pass through the browser or server unnecessarily. Server-only hosted adapters are also supported.
4. **Unified Plat tool surface**: weather queries, forecast changes, subscriptions, rules, backtests and notifications use the same authorized operations as HTTP and MCP. Tool scopes and per-actor identity are checked server-side.
5. **Clients**: browser chat, CLI, API, MCP and scheduled/event-triggered automations all submit and observe the same run IDs. Browser closure does not stop server-owned work.
6. **Workflow orchestration**: single-agent turns, iterative research/verification loops, typed multi-step DAGs, delegated specialist agents and multi-agent handoffs. Shared budgets; no circular delegation; versioned artifacts and checkpoint validation.

## Capability negotiation
Each adapter advertises: chat, tool calling, streamed output, structured output, live steering, native session continuation, effort controls, cancellation, image input, context limits and estimated costs. A missing capability is explicit; a compatibility fallback is opt-in and visible. **Reasoning effort is a request hint only when supported, never a promise to expose private reasoning.**

## Long-running semantics
Persist run/turn/step status and append-only events with monotonic sequence IDs. Support queued/running/waiting-approval/waiting-agent/paused/succeeded/failed/cancelled. Use durable queues and worker leases, heartbeat expiry, idempotency keys and at-least-once execution with deduplicated side effects. Retry only classified transient failures, with backoff and bounded attempts. Resume native sessions where possible; otherwise resume from persisted context with clear loss-of-continuity labeling. Preserve all completed artifacts and provenance.

## Autonomous automation
Support one-off, cron/interval, and event-driven triggers (e.g. new forecast issuance or a material forecast change). Each automation has an owner, explicit authorized tools/scopes, enabled state, timezone, concurrency policy, cost/time/token/step budgets, maximum retries, notifications and audit trail. Pause, cancel, inspect, edit, rerun and disable are first-class. No unattended escalation of permissions.

## Safety and privacy
Read operations may be automatically permitted within scope; writes and externally consequential actions require an explicit policy and, by default, user approval. Approvals are persisted, attributable and bound to exact operation/input; expiration and cancellation are enforced. Never run arbitrary agent-suggested code or shell commands in the app server. CLI agents run under the worker's own OS sandbox and provider permissions; never bypass their controls. Isolate anonymous users, rate-limit requests, redact secrets, and restrict tool result size. Maintain audit logs, user-visible activity and truthful provider availability.

## Implementation sequence
1. Provider-neutral TypeScript contracts, capability validation and tests.
2. PostgreSQL schema for runs/events/approvals/leases and atomic transitions.
3. One working hosted API adapter and one authenticated CLI connector, each with integration tests.
4. Unified Plat endpoints for start/inspect/stream/steer/cancel/approve, then browser chat.
5. Durable scheduling, safe tool execution, restart recovery and unattended automation.
6. Multi-agent delegation, workflow DAGs, cross-provider handoff and advanced budget controls.

**Current status:** only the TypeScript contracts and unit tests in this change are implemented. No model provider, durable worker, browser chat or automation is connected.

## Source capture workflow

The local [source capture workflow](SOURCE_CAPTURE.md) implements a narrow durable queue, leases, candidate review, and published results for browser agents. It is not the general hosted model/provider runtime described above. The browser agent runs separately and cannot approve sources or execute code through the app server.
