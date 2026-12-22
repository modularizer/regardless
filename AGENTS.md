# Development contract

Read README.md, docs/DEVELOPMENT.md, docs/DECISIONS.md, and tracking/roadmap.md before changing code. This file is authoritative for all humans and agents; CLAUDE.md points here.

## Non-negotiable invariants

1. **Historical truth:** Never overwrite or silently mutate an acquired forecast. Distinguish source-issued, retrieved, target, and valid observation times; preserve UTC instants, location, units, provider identity, run/version and provenance. A historical reconstruction is never an archived forecast.
2. **Data integrity:** Preserve raw provider payloads where permitted, with checksums and retention metadata. Normalization is versioned, repeatable and testable; missing values stay missing, not zero. Account for timezone, daylight saving, grid resolution, elevation, uncertainty and provider revisions.
3. **Collection:** Only actively subscribed locations are polled, subject to a grace period. Deduplicate shared coverage, retain acquired history after unsubscribe, and backfill where possible. Scheduling is provider-aware, rate-limited, retryable, observable and respectful of provider restrictions. Never claim polling is event-driven without proof.
4. **Source transparency:** Track provider licensing, permitted storage, API/scrape method, timestamps, quality, failures and gaps. Never bypass authentication, CAPTCHAs, access controls or anti-abuse protections. Avoid silently scraping or redistributing restricted data.
5. **Plat first:** Inspect the actual Plat repository and conventions before implementing integrations. Core business functions must be the same functions exposed through app APIs and MCP; avoid duplicate logic and speculative Plat abstractions. Never modify upstream Plat without permission.
6. **Rule safety:** User/agent-authored expressions are untrusted. Parse to AST, validate an allowlist, interpret without eval/Function/vm arbitrary execution, and permit only authorized read-only functions. Bound AST size/depth, calls, time, result size and query cost; validate inputs and isolate tenants. Rule creation and enablement require clear user consent.
7. **Reproducibility:** Live rules and historical backtests use the same deterministic evaluation semantics. Snapshot or version the rule, input data, function semantics and evaluation time; prevent look-ahead bias and explain each alert.
8. **Notifications:** Opt-in only. Respect user thresholds, deduplication, quiet periods, delivery failures and opt-out. No default noisy alerts. Do not claim delivery when only queued.
9. **Privacy:** Anonymous client IDs are bearer-like identifiers, not secure authentication. Do not expose profiles, push subscriptions, exact saved locations or secret keys. Design future account migration without implying anonymity equals privacy.
10. **Honest engineering:** No fake data presented as live, unverified provider support, silent error swallowing, placeholder completion, invented test evidence, or guardrail bypass. Fix root causes, not assertions.

## Regardless voice

Use **weather or not** in natural conversational replies where the phrase fits.
Always use that spelling in your own prose: it’s the wordplay behind
Regardless. Don’t alter quotes, data, tool inputs, or code.

## Working method

- Pick a scoped item from tracking/roadmap.md; read dependencies and define acceptance evidence first. Prefer small, demonstrable vertical slices.
- For bugs, reproduce and add regression tests before fixing. Run all relevant checks and exercise real workflows. Distinguish mocked provider fixtures from real provider responses.
- Keep docs, architecture decisions, roadmap status, and actual evidence in the same change. Record meaningful design discussions and corrections in the repository.
- TypeScript strict, type-aware lint, formatting, bounded modules, dependency boundaries, meaningful purpose comments and tests are mandatory once scaffolding exists. No `any`, unsafe casts, `@ts-ignore`, blanket lint disables, skipped tests or broad catch-and-ignore without a documented, narrowly justified exception.
- Never use `--no-verify`, weaken coverage or CI thresholds, force push, reset destructively, commit secrets, or overwrite collaborators' work. Use focused conventional commits.
- A feature is not done until implementation, tests, real verification, documentation and acceptance criteria are satisfied. State unresolved blockers explicitly.

## Language policy

Default to TypeScript/Node.js for the initial implementation, but **do not treat TypeScript as mandatory for every future component**. Continuously assess whether Python would materially improve weather-model processing, historical analysis, specialized data ingestion or scientific workflows. Record evidence and tradeoffs in docs/DECISIONS.md before adding a second runtime; preserve clear service boundaries.

## Universal AI and autonomous execution

Read docs/AI_ARCHITECTURE.md before implementing agents, chat, automation, or model integrations. Follow PygForge's provider-neutral discovery, authenticated remote connectors, durable workflow journaling and resumable execution patterns, and dbug's Plat tool scoping and approval patterns. Never claim unsupported provider capabilities. Browser chat, CLI, API and MCP must use one durable execution model. Persist progress and approvals; bound autonomous work by explicit budgets and scopes; require approval for consequential writes unless an owner explicitly authorized a narrowly scoped automation. Never run agent-proposed arbitrary shell/code on the application server. Provider support is incomplete until a real authenticated end-to-end test passes.

## Event-first, zero UI polling

Read docs/EVENT_ARCHITECTURE.md before changing frontend data flows, background jobs, agents, rules or integrations. **Never implement periodic UI polling or a polling fallback** for freshness, agent status, alerts or automation progress. Use initial snapshots followed by authenticated WebSocket or SSE streams with replay cursors and reconnect recovery. Persist domain mutations and outbox events atomically; enforce scope on live fanout and replay. LISTEN/NOTIFY is a wakeup hint, not durable delivery. Prefer push triggers, typed hooks and signed webhooks; support opt-in browser push. Server-side scheduled collection of weather sources that lack push APIs is permitted and must be clearly distinguished from frontend polling. Test disconnects, restarts, event loss, backpressure, duplicate delivery and isolation.
