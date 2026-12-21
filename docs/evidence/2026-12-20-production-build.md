# Production build repair, December 20, 2026

Reproduced the reported `npm run build` failure on this checkout before editing.
Kept strict compiler options and the unknown-valued JSON/array declarations.
Narrowed external records and aggregate fields, decoded receipt indexes at sync
boundaries, corrected optional abort signals and callback arguments, and adapted
archive byte arrays for UTF-8 decoding. The public discovery route writes JSON
using the Node response API it declares.

Verification:

- `npm run build`: passed after the fixes.
- `docker compose build app`: passed, including compilation and production dependency pruning.
- Focused Vitest run across 13 sync, weather parser, planner, SQL, Bluesky and
  calendar suites: 43 passed, one database-dependent test skipped.
- New host bridge fixture suite: two passed. New sync receipt decoder suite:
  two passed; it was added and run before implementation, when it failed.
- Daily weather index and aggregate suites: eight database-dependent tests skipped
  because the test database was not configured.
- `git diff --check`: passed.
- Full `npm run typecheck`: still fails in existing test files, including unknown
  JSON fields, unchecked array entries, an incomplete HttpApp mock and unawaited
  providerIdentity calls. Production source compilation passes.
- Full `npm run lint`: fails with 4,326 errors and three warnings across the
  checkout. The focused lint run also found existing IndexedDB typing/rejection
  issues in reports-checkins. The broader lint cleanup is outside this repair.
- Full `npm run format:check`: fails on 364 files. Preserved existing source
  formatting to avoid a repository-wide rewrite; the two new suites are formatted.

Public availability investigation at 2026-12-21 00:28 UTC:

- Local app and https://regardless.torinhalsted.com/ both returned HTTP 200.
- Existing app and database containers were healthy; the named tunnel was running.
- Opened the public URL in the desktop browser and observed the location chooser
  and server connection panel. The captured script requests returned 200.
- Could not reproduce the reported ERR_FAILED. No tunnel configuration, credentials,
  published site settings or service-worker data were changed. No signed-in workflow
  or live weather provider lookup was tested.
