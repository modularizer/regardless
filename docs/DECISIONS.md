# Decisions and open questions

Record significant technical decisions, corrections, alternatives, tradeoffs and evidence here. This document should evolve with implementation.

## Established product decisions

- Name: **Regardless**.
- Personal/self-hosted first; optionally shared with a few friends.
- Save selected locations, collect while at least one subscriber is active, keep collected history indefinitely.
- Anonymous device IDs stored locally at first, with a future upgrade path to authenticated accounts.
- API/MCP-first via Plat; inspect upstream conventions before coding.
- Agent-authored, AST-validated restricted code expressions for alerts, with deterministic evaluation and historical backtesting.
- Browser notifications are opt-in and highly customizable.
- Backfill genuine historical forecasts and observations where possible; show gaps honestly.
- Adaptive provider-specific collection should seek new issues quickly without redundant polling.

## Local Docker modes (2026-12-17)

Development and compiled startup use the same Compose project, PostgreSQL service, and persistent `regardless_db-data` volume. Development swaps only the app target and source mounts. The launch commands never select host PostgreSQL or create a checkout-specific alternate archive. Existing alternate archives are not modified. Run `npm run check:compose` to verify the resolved configuration; it does not require a running daemon.

## Open architecture decisions

- Exact Plat versions, function conventions and deployment topology.
- Weather sources, licensing, geographic granularity and forecast issuance detection.
- Database partitioning, raw response storage and backup/restore.
- Rule language syntax, interpreter budgets and notification delivery mechanics.
- Activity window, grace period and location deduplication.
- Initial UI framework, accessibility testing and browser support.

No unresolved choice above should be represented as already implemented.

## Backend language decision (2026-12-16)

Start with **Option A: TypeScript/Node.js throughout the application and collection pipeline**, integrated with Plat and PostgreSQL. This minimizes operational complexity for self-hosting and shares types across API, MCP, rules and frontend. **This is a pragmatic initial choice, not a prohibition on Python.** Reevaluate components independently when Python provides a material advantage, especially GRIB/NetCDF handling, numerical weather models, scientific/statistical analysis, geospatial processing, or specialist scraping/data tooling. Document benchmarks, dependency costs, deployment tradeoffs and integration boundaries before introducing a Python worker. Avoid rewriting working TypeScript code without demonstrated benefit.

## AI architecture decision (2026-12-16)

Use a **provider-neutral TypeScript adapter and durable agent runtime** (docs/AI_ARCHITECTURE.md), inspired by PygForge's agentbridge, connector, workflow executor and coordination, and dbug's Plat-facing assistant. Support CLI, hosted/local API, remote MCP agents and first-party browser chat through capability negotiation; treat browser chat as a client, not a separate execution engine. Long-running and unattended work must survive browser closure and process restarts through durable state, worker leases, checkpoints and explicit resume semantics. Support scheduled/event-triggered automation, tool scopes, budgets, approval gates, live progress, cancellation and multi-agent handoffs. Preserve Python as an option for specialized connectors/workers where justified; no second runtime required initially. Initial code provides contracts and unit tests only, not functional providers or durable orchestration.

## Event-first architecture decision (2026-12-16)

The frontend **must never poll** for data freshness or long-running work progress. Use a snapshot + durable push subscription with WebSockets (bidirectional), SSE (one-way), replay cursors and explicit resync on gaps. PostgreSQL transactional outbox is the durable source; LISTEN/NOTIFY only accelerates dispatch. Support typed internal hooks, authenticated signed inbound/outbound webhooks, opt-in web push and event-triggered automations. Event delivery is at least once with idempotent consumers, authorization at replay/fanout, backpressure, observable lag and bounded retries. Weather providers without push may still require server-side scheduled fetches. See docs/EVENT_ARCHITECTURE.md. Initial implementation provides contracts/tests, not live transports.

## Weather webcam capture
Use owner-configured, permission-confirmed HTTPS snapshots or camera-exported image files. Store bounded static JPEG/PNG bytes in PostgreSQL by SHA-256, separate from append-only per-camera receipts and transactional outbox events. Keep source intake and archive viewing private. The acquisition timestamp is not source exposure time. There is no browser camera access and no webcam polling in the UI. See [setup](WEBCAMS.md).

## Report illustrations
Agent-authored reports select bundled images and symbols by validated catalog ID. Optional art is preserved as part of the immutable report spec, never embedded in response values. The browser uses text for labels and accessible control names; illustrations do not stand in for a label, measurement, or camera record. Adding art does not grant any network access to an agent.

## Household profiles
The private instance remains the account boundary. Registered person IDs scope only personal rows, media and reads; shared world data stays outside this scope. Existing rows keep their primary owner key. Browser tabs send an explicit profile with requests. Agent boards lock the selected profile at pairing, and a multi-person observation is reviewed by name and saved in one database transaction. A profile is organization, not a login or privacy boundary within a trusted household.

## Forecast landing: time grid and playback

Use target days down the page and issue/retrieval date across it. Replay turns
the horizontal dimension into time and moves an hourly weather band through
the target dates. Limit interpolation to adjacent archived dates with one
compatible episode. Missing data, an archive check with no version change, or a
split episode must not be drawn as evidence of the same storm. See [Weather
landing](WEATHER_LANDING.md) for thresholds and provenance.

## Private routes by default (2026-12-16)
Every HTTP route requires a loopback Host unless `src/server/route-access.ts` names it as public. The earlier list named private paths instead, and missed the snake_case and kebab-case aliases Plat generates: `/get_saved_forecast` and seven similar archive reads answered any hostname. Aliases now classify the same way as the original name, and an unlisted route fails closed. Agent routes stay reachable through the gateway because they authenticate each request themselves.

## Plat 0.17 and the zod override (2026-12-16)
Plat moved from 0.12.0 to 0.17.2. Responses from every route matched before and after, apart from the version in `/openapi.json`. Plat still declares zod 3, which has a high-severity advisory, but only its type declarations mention zod. `package.json` therefore overrides zod to 4.6.6 or later. Remove the override once Plat drops or updates that dependency.

### Browser forecast change notices

A browser watch pins one model, location and target hour. It stores its archive cursor, baseline and any matching notice atomically in IndexedDB. The committed weather receipt wakes the evaluator, and the explicit check can replay recent receipts when that wake was missed. The hosted and browser paths use one threshold and chronology policy, but do not equate a GFS revision with a Weather.gov forecast. The browser never polls or promises delivery after closing.

### Browser forecast verification

Use one blend, learning and confidence calculation; archive readers differ by platform. The browser accepts the existing verified-high JSON format into an immutable profile-scoped archive, matches only receipts available at the comparable local issue clock, and skips ambiguous issue times. Import does not fetch evidence links or invent missing forecasts. Calibrated ranges require the same sufficient evidence and chronological holdout checks as on the host.

### Browser media rendering

One data-only SVG planner validates component and full-view recipes. Node passes its frames to the existing fixed encoder; the browser uses a local canvas, GIF encoder and native MediaRecorder where MP4 is supported. Browser share links put recipe parameters in the fragment rather than sending data to the static host. Authenticated live board lookup remains a server-only operation. Browser component artwork is loaded only on demand and needs no hosted rendering endpoint.

### Browser and hosted home-layout sync

Portable layouts share capability validation with the browser editor. Revision counters remain local to each store. A private, explicitly configured profile pair records the last agreed content hash; a compare-and-swap write increments the receiver's revision and emits its normal change signal. Neither endpoint strips unsupported hosted artwork/links nor silently chooses between divergent edits. An unconfigured peer may adopt a copy without replacing someone’s saved layout.

### Browser radar and satellite archive

Keep one ruleset for manifest validation, issue/valid/capture timing and radar
metadata. Each store filters by local calendar day and geographic coverage
using its own index. The browser accepts explicitly selected files, commits
a validated batch in one IndexedDB transaction, and previews only stored
bytes. The host retains its existing PostgreSQL collector and SQL view. A
browser import only fetches direct HTTPS image URLs after the user confirms
the exact hosts. The browser enforces CORS, does not follow redirects, and
does not send cookies. No import registers a collector.


### Browser and hosted raster transfer

The opt-in private primary pair copies immutable imagery receipts, original
bytes, capture times, declared coverage and radar metadata without copying
URLs or local paths. Both stores check the same wire schema and receiver-side
checksum. PostgreSQL commits the same raster event as local captures; an
IndexedDB import commits the image and frame together. An identity collision
never overwrites a frame. No collectors or sync schedules are enabled.


### Browser forecast imagery time selection

Save an unmodified MSC GeoMet GDPS total-cloud-cover PNG with explicit
WMS valid time and model reference time. Accept only advertised exact
dimensions, retain the source timestamp separately from browser capture,
and reuse the same raster receipt, validation and sync used for imports.
Do not infer a forecast from satellite observations or silently request a
default run. Browser acquisition remains one-shot and user-initiated.


### Wide forecast scenery

Keep the weather timeline and its data layers unchanged. Render the decorative
scene at bounded display resolution and use one undistorted terrain plate.
On wide layouts, put the horizon farther into the scene and light the ground
with soft local blends instead of hard hourly strips. Cloud banks hold their
volume across a wide cloudy interval; rain and snow remain tied to the
underlying forecast hours. The scene stays inside the unissued part of the grid.


## Main-card conversation

Use a small, versionable allowlist of presentation intents, not generated markup or loosely structured commands. Reuse the existing weather card, grids, graphs and weather reads. A conversation result stores its view parameters, so the same view can be restored from a message or a normal URL with no model. Keep model interpretation behind the existing opt-in transport and out of exact-route execution. Bookmark provenance separately from the changing data it addresses; a saved conversation is not a weather archive.

## Published webpage capture runners

Keep the deterministic HTTP/Chromium connector outside the app server, behind the existing trusted executable and validated result contract. Python is isolated to that optional connector: inert HTML parsing with lxml and rendered DOM inspection with Playwright, no new server dependencies or alternate archive. The agent-browser path continues to use the same lease and review flow. A source's archived page captures are selectable by exact place in the hosted grid, distinct from Open-Meteo models and NWS endpoints.

## Locations are installation-neutral

A new browser profile has no forecast location until the visitor chooses a place or grants geolocation. Shared place links and explicitly saved selections are supported; no installer or preset supplies a personal city. Deterministic publisher recipes are configured locally per site and location. Station observations and environmental readings must come from the request's verified nearby coverage; outside coverage report unavailable or explicitly label an estimate, never reuse another place's readings.

### Separate daily snow aggregates from storm reports

Use the existing measured daily snow series for SQL totals, counts, and rankings.
Storm reports are still useful for looking up individual events, but are
irregular and can be unavailable independently of NOAA's daily station data.
Never make daily coverage depend on storm report availability or treat a storm
report as a daily measurement. Existing storm-series data stays intact.

## Browser release shell and location-first loading

The public custom domain and GitHub Pages were checked on Dec 22 against the synced public release. The HTML differed only by Cloudflare's injected script; the forecast JS, CSS and runtime matched byte-for-byte. A real 390×844 Chromium session retrieved weather for a simulated Bend device location, displayed the skeleton, then incorrectly collapsed it during unresolved GPS/time-zone lookup. A warm reload displayed cached readings at about one second while fresh data followed. The live worker's 429-file atomic install was still pending after 27 seconds; this can delay an update of an existing cache. The actual cache on any particular phone was not inspected.

Keep the full skeleton during permission/GPS/time-zone resolution, with real device-local date/hour labels and shared short two-hour formatting. Show the location recovery interface only after a terminal failure or deliberate absence of location. Cache first for the exact versioned HTML and required transitive home entry graph (102 files, about 2.1 MB in the tested build), and cache other known static assets on demand. Optional pages/downloads must not block worker installation. Recheck the worker on navigation without force-reloading drafts or deleting IndexedDB. A missing essential module fails the build; provider data never enters the static shell cache.

Verified the old worker upgrading to the new worker in an actual 390×844 Chromium browser with an optional static asset deliberately unavailable, preserving an existing IndexedDB record and showing the full skeleton during delayed location resolution. Terminal location denial releases the skeleton. Unit tests cover the exact shell graph, optional/private asset treatment, location phases, cache race, preloading and shared clock labels. The private change still requires an explicit public release; an actual phone's existing worker state was not available.
