# Regardless

<img src="assets/regardless-logo.svg" alt="Regardless logo" width="180" />

**Weather forecasts have a history. Regardless remembers it.**

Regardless is a self-hosted weather-history and forecast-intelligence application. Instead of showing only the latest forecast, it preserves what each source predicted at each point in time, compares predictions with observations, and lets users inspect forecast evolution, accuracy, and meaningful changes.

## Goals

- Archive timestamped forecasts from multiple providers without overwriting earlier predictions.
- Backfill genuine archived forecasts and historical observations where available; disclose gaps and provenance.
- Collect data only for subscribed locations, share collection across nearby subscribers, and retain acquired history permanently.
- Adapt polling to each provider's actual publication cadence, capturing changes promptly without wasteful requests.
- Offer approachable timelines, forecast-vs-actual charts, provider comparisons, and data-quality indicators.
- Let users describe custom alerts to AI agents. Agents author constrained, auditable rules; a deterministic AST interpreter evaluates them and supports historical backtesting.
- Build on **Plat**, with the same core functions exposed to application clients and MCP agents.
- Start with anonymous browser-based device profiles and opt-in Web Push; allow future authenticated accounts.
- Prioritize personal hosting and a few friends, not large-scale public deployment.

## Initial UX concept

Choose a location → see today's forecast and recent changes → select a future or historical date → scrub through **what was predicted when**, alongside actual observations when available. An assistant helps formulate, validate, preview, backtest, and enable customized alerts. Show data source, forecast issuance time, retrieval time, coverage gaps, and units clearly.

## Architecture direction

- TypeScript-first, modular, PostgreSQL-backed self-hosted service.
- Provider adapters for APIs and permitted website extraction; preserve original payloads when feasible.
- Separate forecast **issue time**, **target time**, **collection time**, and observation time.
- Append-only forecast snapshots and versioned transformations; normalized query models derived from immutable source records.
- Background workers for adaptive polling, backfill, alert evaluation, and delivery.
- Plat functions are the application API and MCP surface; no duplicate business logic in transport adapters.
- Restricted AST rule evaluator: allowlisted read-only functions, bounded resources, no arbitrary JS execution.
- Explicitly distinguish measured observations, estimates, archived predictions, and reconstructed model data.

The working forecast explorer covers live and historical comparisons plus optional local captures. The rest of this section describes the broader project, not features already enabled.

## Repository guide

- [AGENTS.md](AGENTS.md) — authoritative development contract for humans and agents.
- [CLAUDE.md](CLAUDE.md) — agent entrypoint referring to the same contract.
- [docs/WEATHER_LANDING.md](docs/WEATHER_LANDING.md) — forecast-history rows and weather-band replay.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — quality gates, architecture boundaries, and evidence.
- [docs/TUNNEL.md](docs/TUNNEL.md) — Cloudflare tunnel in Docker, Google Authenticator pairing, and admin QR sharing.
- [docs/DECISIONS.md](docs/DECISIONS.md) — architecture decisions and open questions.
- [docs/HOUSEHOLD.md](docs/HOUSEHOLD.md) — household profiles and multi-person outfit logging.
- [tracking/roadmap.md](tracking/roadmap.md) — prioritized, testable tasks.

## Getting started

With Docker Compose 2.24+ (Linux, or Docker Desktop with host networking enabled):

```sh
docker compose up -d --build
```

This starts the app at **http://127.0.0.1:3000/** with a permanent PostgreSQL archive. To change settings, copy `.env.example` to `.env` and run the command again:

- `PORT`: the app's port.
- `DB_PORT`: optional. The database listens on 5432 inside Docker and is not exposed; set this to also reach it at `127.0.0.1:<DB_PORT>`.

`docker compose down` stops both and keeps your data.

With Docker and a host Node.js 18+ to run npm, these commands use the same `regardless` Compose project and existing `regardless_db-data` PostgreSQL volume:

- `npm run dev`: run the app in Docker with writable mounts for `src/`, `public/`, `scripts/`, and `docs/`. On a local Docker host, Ask with Claude Code can update tracked files in these directories when asked to change the code. Edits remain in your working tree; there is no automatic commit, push, or production deploy. Production and weather-only agent keys do not get this capability.
- `npm start` (or `npm run start`): run the compiled app in Docker.
- `npm run stop` (or `reg stop`): stop the app and database without deleting the volume.

Direct loopback needs no remote credential. The host launcher creates a private remote-access secret in `.env`. In the local admin browser, use `/access` in Ask to issue or revoke a remote password or one-time code. Use only HTTPS for remote connections. [Agent gateway setup](docs/AGENT_CONNECTIONS.md#remote-access-grants) explains how to send these grants; the host secret is never shared.

Stop the old foreground command with Ctrl+C before switching modes. Existing recognized databases receive the additive schema updates at startup. A separate old host-managed archive or checkout-specific Docker volume is not erased or imported automatically.

Both `npm run dev` and `npm run start` set up the app and prepare local Qwen automatically. They reuse a cloud-disabled Ollama on local port 11434 and any compatible installed Qwen. Otherwise they start a private loopback-only Ollama container with its own persistent model volume. The first run can download several GB for Ollama plus about 1 GB for the model; weather does not wait for it. Choose **Refresh model list** in Ask after the terminal reports that Qwen is ready. Set `REGARDLESS_AUTO_QWEN=0` in `.env` to skip provisioning. No Ollama cloud setting is changed.

`npm run setup` also installs the locked host tools for CLI development (requires Node.js 22.9+ on the host). `reg start` uses the same launch as `npm run start`. Normal launches create Web Push keys only when needed, install the optional Unix `reg` launcher when free, and never reset the database volume.

For your own permanent forecast history, enable [local captures](docs/LOCAL_ARCHIVE.md). Collection is opt-in and limited to your watch file. [Air quality and fire reports](docs/ENVIRONMENT.md) have their own sources and saved history. You can also [archive authorized weather webcam images](docs/WEBCAMS.md) directly in PostgreSQL. [More weather records](docs/RECORDS.md) covers regional watch plans, physical measurements, severe-weather reports, map imagery, alerts, earthquakes, and storage. [Published forecasts](docs/PUBLISHED_FORECASTS.md) and [agent-assisted source capture](docs/SOURCE_CAPTURE.md) are separate from raw model comparison. Source capture supports an operator-approved browser connector, a review queue and authorized webcam capture. It does not install agents, schedule jobs or enable web scraping by default. [My weather log](docs/PERSONAL_WEATHER.md) keeps personal observations and forecasts (measurements and notes) separate from provider data. [Local sensors](docs/LOCAL_SENSORS.md) supports read-only Daikin thermostat and Home Assistant setup, plus indoor/outdoor reading imports. [Ask about the weather](docs/ANSWER_TOOLS.md) opens reusable answers while the standard explorer remains available. The app does not yet manage per-user subscriptions or run alerts. Browser queries are user-driven; there is no background UI polling. The developer API is available at `/docs`. See [Connect an agent](docs/AGENT_CONNECTIONS.md#fast-setup-no-cloudflare-required) to create a revocable credential and get a copyable MCP URL.

See [source policy and test evidence](docs/EXPLORER.md) before hosting it beyond personal, noncommercial use.

## Guiding principle

**Never present today's reconstruction as yesterday's prediction. Never silently overwrite the past.**

### Browser-only mode

Use `npm run build:browser` to build the static forecast app with IndexedDB and no Regardless server. See the [browser-only guide](docs/BROWSER_RUNTIME.md) for setup and source compatibility.



### Optional Groq setup

The first interactive launch without a key opens the [Groq keys page](https://console.groq.com/keys) and provides a hidden paste prompt in that same terminal. Press Enter without a key to skip and start Regardless. Until a key is saved, the terminal offers the optional paste prompt on interactive launches; the browser page opens only once. On the host, `npm run configure:groq` walks you through making a key, checks access without generating a response, and saves it in the checkout’s ignored, owner-only `.env`. Restart with the same command you used before. Set `REGARDLESS_OPEN_GROQ=0` to skip the automatic Groq setup prompt.

Host AI detection reports known executables on the launching user’s PATH. It passes only tool IDs to Docker, not executables, install paths, credentials, or the Docker socket. An installed tool is not automatically enabled as a runner.


Ask can look up public references using Wikipedia, Wikimedia Commons, Bluesky, and configured public weather feeds. Optional broader web results are available with `REGARDLESS_BRAVE_SEARCH_API_KEY` on hosted installs; choose a Brave plan that permits archived responses. Ask sends only the displayed search keywords, not a chat transcript or device coordinates, to the search service. Web links are not weather observations.
