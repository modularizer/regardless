# Static navigation repair, December 20, 2026

Reproduced ERR_FAILED on the public browser-weather-sync route in an existing
Chromium profile while a fresh private window loaded successfully. The public
HTML and sync discovery endpoint returned 200. Cache inspection confirmed both
index.html and browser-weather-sync.html had redirected=true, following the
static host's 308 redirect to extensionless paths. Chromium rejects these cached
redirected responses for manual-redirect navigations.

The generated worker now wraps redirected cached navigation responses with a
fresh Response preserving body, status and headers. Explicit static pages take
precedence over the permissive weather-path grammar. Updates call skipWaiting
only after shell installation completes, then use the existing clients.claim;
no page reload or IndexedDB deletion is performed.

Validation:

- Added regression cases before each response/routing fix and observed failures.
- Five focused Vitest tests pass, covering redirected root/sync/here responses,
  ordinary cached responses, static-page routing, here routing and update order.
- Focused ESLint, Prettier and git diff --check pass.
- Browser build with --cloudflare-pages passes.
- Built a local server reproducing the host's HTML redirects and verified the
  worker can activate over a previous worker without deleting its saved cache.
- Preview deployment: https://f564148e.regardless.pages.dev
- On the Cloudflare preview, opened sync, navigated to here and reloaded here
  with an active service worker: the pages loaded without ERR_FAILED. The local
  existing-worker update also returned the correct Weather sync page.
- Published the verified static build to the existing Cloudflare Pages production
  project. Deployment ddbbb760-356c-43f9-a2dd-74dd92a721c8 is listed as Production
  on main. The custom domain serves the repaired worker.
- Opened the live /here route, waited for service-worker control, then called
  location.reload(): the main page loaded without ERR_FAILED.
- Also updated the previously broken browser session in place and loaded /here
  successfully without clearing Cache Storage or IndexedDB.
- No connection token, sync transfer, OTP pairing or live weather-provider
  workflow was exercised.
