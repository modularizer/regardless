# Event-first architecture: no UI polling

## Non-negotiable rule
**The browser never polls for freshness or task progress.** On first load it fetches an authoritative snapshot, then subscribes to a push stream. On reconnect it resumes from its last acknowledged event cursor and fetches a fresh snapshot only if retention has expired or a gap cannot be replayed. No setInterval refetching, short-interval status requests, or polling fallbacks. Explicit user refresh is allowed. Upstream weather providers without push APIs may require scheduled server-side fetches; those are collection jobs, not UI polling.

## Event model and transactional outbox
All domain changes (forecast ingested, provider issuance detected, forecast changed, rule triggered, notification queued/delivered, agent run/step/tool activity, approval requested/resolved, automation started/finished, subscription changed, webhook delivery) produce typed events. Persist state and outbox event in the **same PostgreSQL transaction**, then asynchronously fan out. Events have unique IDs, schema versions, aggregate type/ID, per-aggregate sequence, UTC occurrence and recording timestamps, actor/owner, correlation/causation IDs, visibility scope and validated payload. Preserve immutable event records; retention, redaction and compaction policies must be explicit. Never expose internal secrets in payloads.

## Real-time transport
- **WebSocket**: preferred bidirectional transport for interactive agent chat, live steering, approvals, collaborative controls and multiplexed subscriptions. Authenticate during connection setup and reauthorize subscriptions and actions. Heartbeats are transport liveness only, not application polling.
- **SSE**: first-class one-way alternative for dashboards, timelines and clients that cannot use WebSockets. Support Last-Event-ID / cursor resume and authenticated scoped subscriptions. Native EventSource header constraints require a safe auth strategy; never put long-lived bearer secrets in URLs.
- **HTTP / Plat API**: initial snapshots, commands, history and event replay; command responses acknowledge acceptance, not final completion. The same backend functions serve HTTP and MCP.
- **Web push**: optional permission-based background/browser notifications, distinct from active-tab SSE/WebSocket. Respect opt-in, unsubscribe, deduplication and delivery outcomes.
- **Webhooks**: signed outbound HTTPS delivery with stable event IDs, timestamped signatures, replay protection, retries/backoff, dead-letter visibility, filtering and endpoint verification. Inbound webhooks authenticate signatures, validate payload/schema, enforce idempotency and rate limits.
- **Internal hooks**: typed lifecycle handlers and extensible event subscriptions, isolated from transaction commits; handlers must not block user writes. Handlers declare permissions, timeouts and failure policy. Never execute arbitrary code supplied by untrusted users.

## Event router, subscriptions and automations
An event router matches scoped, versioned event types and optional validated filters to subscribers and automation triggers. Durable automation triggers are transactional and idempotent (one logical run per event+automation version); support debounce, throttle, aggregation windows, concurrency policy, quiet periods and causal-loop protection. Maintain clear separation of commands, facts (events) and derived notifications. Per-owner authorization is enforced at fanout and replay, not just at connection time.

## Reliability
Use PostgreSQL outbox + dedicated dispatcher with LISTEN/NOTIFY as a **wake-up optimization**, not a durable queue: notifications can be lost during disconnects. Workers claim outbox rows with leases/locking, publish at least once, and record delivery attempts. Consumers deduplicate by event ID and per-aggregate sequence. On reconnect, clients send a cursor and receive missed events in order; detect cursor expiration and resynchronize with snapshot. Apply bounded buffers/backpressure and disconnect slow consumers with an explicit resume cursor. Use heartbeat, connection state, retry with jitter and observable lag; **never fall back to periodic UI polling**. PostgreSQL recovery can use scheduled server-side reconciliation to catch missed wakeups; this does not violate the UI rule.

## Security and operations
Enforce tenant/user scope on subscribe, replay, webhook configuration and command execution. Limit connection counts, subscriptions, payload size, event rate, replay windows and webhook destinations; mitigate SSRF for outbound hooks. Trace events across provider ingestion -> rule -> automation -> agent -> notification with correlation IDs. Surface event lag, active streams, retries, dead letters and delivery receipts in an operator UI. Version event schemas and document compatibility.

## Implementation milestones
1. Shared typed event envelopes and subscription/replay contracts with tests.
2. PostgreSQL outbox schema, transactional publish, dispatcher, lease/recovery and consumer deduplication tests.
3. Authenticated WebSocket and SSE gateways with cursor replay, access isolation and reconnect tests.
4. Browser event client with snapshot + stream, gap handling and **no polling**; test under disconnect/restart/backpressure.
5. Hooks, signed webhooks, web push and event-driven automations with idempotency, security and delivery tests.

**Current state:** typed event contracts and unit tests exist; no dispatcher, WebSocket, SSE, webhook or push infrastructure is running yet.

## Implementation notes (2026-12-16)

The baseline [database schema](../db/migrations/0001_initial.sql), `src/storage/database.ts`, `src/events/postgres.ts`, and `src/events/stream.ts`, along with their tests, provide initial tables, transaction boundaries, an append + outbox operation, scoped cursor replay, and a subscribe-before-replay transport-neutral stream. **Not yet implemented:** outbox dispatcher, durable LISTEN/NOTIFY listener, SSE/WebSocket HTTP gateways, client connection handling, authorization integration, cursor-expiry detection, webhook signing, browser push, and real PostgreSQL integration tests. In particular, the transport-neutral feed is an interface, not a working network stream. The current stream contract assumes numeric global event offsets and requires a trusted authenticated gateway. No UI polling has been introduced.
