# Development standards

## Architecture and implementation

- TypeScript strict mode with no implicit any and type-aware ESLint; Prettier; no warnings. Add hooks and CI as part of first runnable scaffold.
- Prefer pure domain functions; keep providers, scheduling, persistence, notification evaluation, HTTP, MCP and UI separate.
- Inspect actual Plat API and repository conventions before deciding project structure or exposing functions.
- Use PostgreSQL for durable time-series metadata and normalized records; schema, migration strategy, indexes and retention policy require design review. Raw responses may use compressed object storage or DB, with traceable hashes.
- Make timestamps, measurement units, coordinate systems, elevation and forecast issue/target distinction explicit in types and tests.
- Default source files to <=400 lines excluding generated files; split by responsibility rather than gaming the limit. Every module needs a concise purpose comment and public functions need useful documentation.
- Provider adapters must be independently testable with captured fixtures and provenance; use idempotent ingestion keys and transaction-safe persistence.
- Implement polling with rate limits, conditional HTTP requests where supported, jitter, backoff, per-provider health metrics and deduplication. A changed HTTP response does not necessarily mean a new forecast issuance.
- Rule interpreter: explicit syntax/AST allowlist; no arbitrary code execution or network calls; enforce resource budgets and tenant access on every approved function.

## Quality gates

Before a change is considered complete:
1. Run format, strict typecheck, lint with zero warnings, unit/integration tests, and build.
2. Add regression coverage for bug fixes and edge cases (DST, missing data, provider corrections, duplicate ingestion, backfill, retries, sandbox escapes).
3. Test real provider integration when applicable, clearly separating live checks from recorded fixtures.
4. Verify relevant browser UX and accessibility, including loading/error/empty states.
5. Record commands, results, environment and any limitations in PR or task evidence.

Initial quality targets: >=90% branch coverage for core forecast normalization, collection scheduling, and rule interpretation; coverage gates should be enforced once these modules exist. No test skipping, blanket exclusions, lint disabling, or quality threshold reductions to get green CI. If a tool is not yet configured, state **not configured** rather than passing.

### What is configured today

`npm run check` runs strict typecheck, type-aware ESLint with zero warnings, a Prettier check, Vitest with coverage, and the build. CI runs the same command.

Coverage fails below 90% branches in any core module listed in `vitest.config.ts`: forecast normalization, capture planning and rule interpretation. Add new core modules to that list. Run `npm run format` to fix formatting; Markdown and SQL are not formatted.

ESLint also enforces the 400-line limit. Twelve older files are still longer; `eslint.config.js` holds each at its current size, and those caps may only go down. Larger pages are split by responsibility: `src/server/main.ts` mounts the groups in `src/server/routes`, and each large browser page has an entry file plus modules sharing one `<page>-state.js`. Add every new browser module to `src/server/static-files.ts`; a test fails if an imported module is not served or a name is not exported.

Tests that need PostgreSQL are skipped unless `RASTER_TEST_DATABASE_URL` is set. CI always sets it. To run them locally:

```sh
docker run -d --name regardless-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:5741:5432 postgres:17
export RASTER_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:5741/postgres
npm run check
```

Each run creates its own `regardless_test_…` database on that server, applies the baseline, and drops it afterwards. The database named in the URL is never written to, but the user needs permission to create databases.

## Git and collaboration

- Conventional commits, small scoped changes, no force pushes or destructive resets.
- Never bypass hooks, alter unrelated files, commit credentials, or silently rewrite history.
- Preserve others' concurrent changes; inspect working tree before editing.
- Track decisions and evidence with the change, not only in chat.
- Dependencies must be justified, pinned appropriately and reviewed for security.

## Language choice and reevaluation

Use TypeScript/Node.js by default for the initial Plat application, collectors, API, MCP and rules. **Actively watch for components better served by Python** (especially scientific weather-data formats, numerical analysis, statistical tooling and specialized ingestion). Do not force TypeScript when a clear, evidence-backed Python advantage emerges. Keep collector and analysis interfaces language-neutral enough to support isolated Python workers later. A Python addition requires a documented decision including measurable benefit, test strategy and self-hosted deployment impact.
