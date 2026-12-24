# Roadmap

These are **planned tasks, not completed features**. Update status only with evidence.

| Priority | Task | Acceptance criteria |
| --- | --- | --- |
| P0 | Inspect Plat and choose project skeleton | Document actual upstream patterns, dependencies and integration boundaries before scaffolding. |
| P0 | Validate source inventory | Test at least two free forecast sources and one historical observation source; record terms, coverage, issued-at semantics and sample payloads. |
| P0 | Design temporal data model | Migration and tests for provider, location, issuance time, target time, retrieval time, units, provenance, deduplication and immutable snapshots. |
| P0 | Build first ingestion vertical slice | Optional operator watch file, live data, PostgreSQL append-only captures, deduplication, and transactional events. See [local archive](../docs/LOCAL_ARCHIVE.md). Per-user subscriptions and adaptive polling remain open. |
| P0 | Build forecast-history UX | Implemented a browser explorer for cities, dates, metrics, fixed lead archives, and comparisons against separately labeled references. A separate exact-run view uses explicit model initialization timestamps; public release times are not inferred. See [evidence and remaining work](../docs/EXPLORER.md). |
| P0 | Verify browser release and cache upgrade | Dec 22: confirmed actual custom-domain JS/CSS match public release; repaired GPS-loading collapse and oversized service-worker precache. Real mobile-size browser upgraded an old worker with optional asset unavailable and IndexedDB retained; private fixes await public release. |
| P1 | Adaptive collection | Learn publication cadence; ETag/Last-Modified where available; rate limiting, retries, fallback checks and schedule/health tests. |
| P1 | Historical backfill | Provenance-aware import; authentic forecasts distinct from observations and reanalysis; gap reporting and deduplication. |
| P1 | Plat API and MCP surface | Shared documented functions for querying weather, forecast changes, subscriptions and provider accuracy; agent tests. |
| P1 | Anonymous profiles and subscriptions | Stable local ID, per-device subscriptions, inactivity grace period, shared collection and permanent history; privacy review. |
| P1 | Safe AST rule evaluator | Strict syntax allowlist, approved read-only functions, budgets, escape tests and deterministic evaluation. |
| P1 | Rule backtesting and notifications | Historical replay without look-ahead, explainable triggers, opt-in push, dedupe and unsubscribe tests. |
| P2 | Multiple providers and accuracy | Compare like-for-like forecasts, handle grid/elevation differences, and publish statistically appropriate error measures. |
| P2 | AI-assisted rule authoring UX | Agent drafts, validates, explains and previews rule before user enables it. |

## Evidence convention

For each task, record implementation references, commands actually executed, results, real-vs-mock distinctions, outstanding issues and any changed assumptions. Do not report work as complete based on plans or unexecuted tests.

## AI agent foundation — newly scoped work

| Priority | Task | Acceptance criteria |
| --- | --- | --- |
| P0 | Provider-neutral TypeScript contracts | Agent descriptor, capabilities, sessions, events, registry and unit tests. **Initial contracts committed; execution not implemented.** |
| P0 | Durable agent state in PostgreSQL | Migrations, atomic run/step/event transitions, monotonic sequence, approval records, worker leases, heartbeat/recovery, concurrency and idempotency tests. |
| P0 | Real agent adapters | One hosted API and one installed CLI connector, authenticated end-to-end tests, capability discovery, streaming, cancellation and truthful unsupported-feature reporting. |
| P0 | Plat agent operations | Shared authorized start/status/events/steer/cancel/approve endpoints and MCP tools; owner isolation and read/write enforcement. |
| P1 | Browser chat and run activity UI | Submit work, reconnect to running sessions, see streamed steps and tool calls, approve writes, pause/cancel and inspect artifacts. |
| P1 | Durable automation scheduler | Once/interval/cron/forecast-event triggers, ownership, scoped permissions, budgets, retries, deduplication, timezone and restart tests. |
| P1 | Autonomous iterative workflows | Plan/execute/verify loops, checkpoint/resume, failure classification, spend accounting, user-visible outcomes. |
| P2 | Multi-agent coordination | Delegation, specialist roles, revision ownership, cross-provider handoff, cycle prevention and shared budgets. |
| P2 | Broad provider ecosystem | Additional CLI/API/local/MCP adapters and optional Python worker bridge, each independently verified. |

## Event-first infrastructure — required foundation

| Priority | Task | Acceptance criteria |
| --- | --- | --- |
| P0 | Typed event contracts and hook registry | Event envelope, scoped subscriptions, stream frames and tests. **Initial contracts committed; no delivery implemented.** |
| P0 | Transactional outbox and dispatcher | Atomic domain write + event, durable replay, leases, retry/recovery, duplicate suppression, crash tests. |
| P0 | WebSocket and SSE gateways | Authenticated push streams, cursor replay, scoped fanout, reconnect and backpressure tests. |
| P0 | Zero-polling browser event client | Snapshot + push subscription; reconnect/replay/resync; no timer-based fetches or polling fallback; integration tests. |
| P1 | Hook and webhook infrastructure | Typed internal hooks, signed outbound/inbound webhooks, endpoint safety, retries, dead letters, replay protection. |
| P1 | Browser web push | Opt-in subscriptions, background delivery, deduplication, unsubscribe and delivery reporting. |
| P1 | Event-driven automation triggers | Event matching, debounce, idempotent execution, loop protection, budget and permission enforcement. |

### Current foundation evidence (2026-12-16)

Verified on Node 22 with PostgreSQL 17:

- The single SQL baseline (`db/migrations/0001_initial.sql`) applies to an empty database through `scripts/init-db.mjs`, and a second run leaves it alone.
- The full suite, including the PostgreSQL integration tests, passes on a new database for each run. These cover transactional event and outbox writes, profile isolation, check-in wakes and forecast-change notices.
- The server survives PostgreSQL stopping and restarting. Archive requests return 503 in between.
- `npm run check` enforces type-aware lint, formatting, and at least 90% branch coverage in each core forecast, capture-plan and rule module.
- Archive, profile and device routes refuse non-loopback hosts under every alias Plat generates.

Still open: the outbox dispatcher (leases, retries, dead letters), authenticated WebSocket/SSE replay from stored events, durable agent runs, and a migration runner for upgrading an existing archive. Agent boards stream over SSE from memory only and do not replay.

CI is configured to run the same checks with PostgreSQL, but GitHub has not started recent jobs because of an account billing or spending limit. Treat CI as unverified until a run completes.

### Outfit context

- Add optional hair length and facial hair to private outfit observations. Acceptance: presets and custom text, hair-only save, reload showing the original values, and no changes to personal forecasts or existing outfit history.

### Water and extensible measurements

- Log personal ocean observations and forecasts, including numeric water and wave readings, datum-tagged tides, and explicitly entered conditions. Store public-source offshore model and NOAA gauge/prediction snapshots separately.
- Log lake ice coverage, separately entered minimum/maximum/average thickness and named or geolocated spot readings. Do not infer safety or lake-wide conditions from the spot samples.
- Reuse private custom numeric metrics across observations and forecasts; snapshot names and units. Provide an explicit local JSON collector entry point without enabling outside jobs.

### Trail reports and grooming

- Record dated, owner-local sport reports with surface, condition, numeric metrics and notes. Accept private GPX tracks, preserve segment gaps, map grooming by reported time, and optionally attach a locally processed photo with reviewable metadata.
  Verified with PostgreSQL and phone-width Chromium: 3,200-point GPX with two segments, post-ride metrics, reopened grooming map routes, and JPEG GPS/time detection with metadata removed from the archived image.

### Authorized grooming and webcam analysis

- Sync owner-approved normalized grooming feeds by ID, with source attribution, true grooming times and archived revisions. Virginia Meissner links to the official provider pending access that permits archiving.
- Analyze permission-confirmed webcam still links with optional local OCR, calibrated color regions, or a queued review task. Export only pre-cutoff training images for agent-assisted calibration; backtest independently on later reviewed frames.

### Sky and trail context

- Trail crowd and parking availability are separately optional observations. Counts and wait time can be recorded with numeric shortcuts.
- Add UTC-versioned calculated sunrise/sunset and lunar phase for past and future dates, with optional immutable snapshots.
- Archive NOAA OVATION forecasts separately from personal aurora observations, retaining valid and retrieval timestamps and explicit non-sightings.

### Voice-first MVP and agent workbench

- Speak or type to show an animated forecast, a sky reading, an archive result, a private check-in, or a record draft. Preserve bounded date/lead context between turns.
- Pair a trusted agent to an expiring live board. Register typed views and read-only parameterized analyses for owner review. Support guarded report schemas and immutable owner-confirmed report saves.
- Provide separate authenticated agent ingress, typed live views, and server-generated media. Use a dedicated loopback gateway for a Cloudflare tunnel; native OAuth was not configured. Make due check-ins recoverable using the opt-in durable cron worker.
- Illustrate native custom reports with a discoverable, local-only art catalog. Acceptance: agent selects report, question, and answer art by ID; owner can read, select, review and save with or without the art.
- Add browser-profile theme defaults and one-off render overrides shared across SVG, PNG, GIF and MP4. Agent requests cannot change owner preferences.
- Expand the report art gallery to a searchable collection with bounded browsing and paged agent discovery. Preserve legacy pack IDs and keep the wider catalog offline.

### Household profiles
- Keep personal wardrobes, reports, photos, preferences and observations separate while retaining shared weather sources. Validate person selection in the local dashboard and bind trusted agent sessions to their original profile.
- Support one spoken or typed sentence describing distinct people’s outfits, an attributed review, and all-or-nothing archival of the observations.

### Conversation-first outfit logging
- Review and correct named outfit drafts by voice or text with explicit save/cancel commands. The visual twin should present information without exposing a form by default. Preserve the original profile scopes and atomically save both entries.
- Provide a separately opted-in, scoped bot capability for the same draft and confirmation flow; no unrelated archive writes or assumption that an external provider is connected.
- Render a single validated component or an entire ordered view over authenticated GET or POST, with URL-selectable rendering options and paired board references. No arbitrary page screenshotting or remote resources.

### Forecast landing

- Weather hero, current-hour archive comparison, ten aligned daily forecast rows,
  and pause/scrub for hourly heat, cold, and storm shapes. Never manufacture
  historical revisions or present the playback as a physical storm track.

- Zoom the target-date axis from days to 12-, 6-, 3- or 1-hour rows.
  Keep issue dates fixed and use original hourly forecasts, including DST.
- Draw the same illustrated weather vocabulary in the static atlas and replay.

### Browser-only forecast analysis

- Implemented next-week revision and model comparisons using the same daily aggregation as hosted mode. Verified with the hosted PostgreSQL archive test and with a static Chromium Ask flow using two fixture vintages, then reloading offline.
- Current-hour comparison uses the same earlier-vintage and observation pairing rules. Verified offline in the Ask UI with an earlier forecast plus separate personal air and feels-like readings, and against the hosted archive in PostgreSQL.
- Browser forecast watches evaluate opt-in temperature thresholds against newly archived Open-Meteo GFS revisions, with manual recovery, profile-scoped notice history and no UI polling. Verified the Ask flow with Chromium fixtures and reran the PostgreSQL Weather.gov/outbox tests.
- Browser confidence and trust policy use the shared weighting, learning and independent holdout calculation against IndexedDB captures plus reviewed verified highs. Verified the real Ask UI with 36 fixture days (27 calibration, nine held out), and tested repeat imports, revision conflicts and profile scope. Always-on collection and push remain host-dependent.

### Browser media exports

- Implemented static catalog previews, typed component and multi-card recipe rendering, SVG/PNG/GIF and browser-dependent MP4 downloads, and PNG export from saved forecast comparison charts. Verified the mobile Chromium flow, offline view render, file decoding and byte-identical browser/hosted SVG for the same recipe and theme.
- The authenticated media API and live board lookup remain host features; rendering the interactive forecast grid's full playback as a movie is separate from card export.

### Browser home-layout sync

- Implemented opt-in upload, download and two-way transfer for compatible layouts. Verified with Chromium and PostgreSQL: a separate open Ask tab updated, repeat sync did not duplicate events, and divergent or hosted-only layouts were preserved.
- Remaining profile sync work includes profile definitions and personal appearance; hosted artwork is not copied by this layout transfer.

### Browser raster imagery

- The Explore imagery viewer reads an IndexedDB archive without a host.
  Import the existing frame manifest format and authorized JPEG/PNG files.
  Verified in Chromium across an offline reload with byte identity, atomic
  rejection, duplicate imports and date-line selection; hosted PostgreSQL
  capture and readback still pass. Explicit direct HTTPS capture from
  approved CORS-enabled image origins is available without a relay. Built-in
  IEM NEXRAD and NOAA GOES observation capture is available on demand.
  MSC GeoMet GDPS cloud forecasts use exact published reference and valid
  times and persist the PNG for offline replay. Built-in forecast reflectivity
  and configured collection remain open.
  Optional private primary-pair sync transfers
  exact raster bytes and provenance in either direction without overwriting
  an existing frame.


### Main-card Ask

- Dec 24: release-aware browser updates preserve the last verified offline shell and user data, activate only matching HTML and core asset hashes, revalidate mutable HTTP assets, and refresh untouched documents automatically. Actual three-release Chromium test preserved a draft, IndexedDB and localStorage, and reopened offline. Production header and release verification required.

- Dec 24: the private/public sync dropped the previously public Groq browser initializer. Restore its original byte-identical public artifact and automatic connection, without rolling back browser skeleton, caching or other changes. Protect the exact restored artifact by blob hash in sync; all new private credentials remain excluded. Exact unqualified recent-snowfall question maps to the existing measured-data route and is tested separately; provider-dependent requests still use Groq.

- Home Ask can select the daily overview, hourly charts, a forecast at a particular lead, the existing history and years views, and exact weather searches. The same card and URLs are used with or without a model.
- Desktop conversation rail; mobile transcript sheet; locally saved chats can be ended and reopened. Model-backed intent selection remains opt-in.
- Verify fresh share links using recipient location, a point, a place and region, and a street address. Named lookups use the existing geocoder and surface ambiguity.

### Published forecast sources

- Ship deterministic GET and JavaScript-rendered Chromium capture recipes with the existing trusted operator connector. Browser-driving agents continue through the same leased result and review flow. Only archived captures enter the hosted Home source switch.
- Offer Weather.gov as an independently published official API source. Track named consumer products separately; don't equate a public numerical model, Google's developer API, Apple WeatherKit, or The Weather Company B2B access with the exact consumer forecast without evidence.
