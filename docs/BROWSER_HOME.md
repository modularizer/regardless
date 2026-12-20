# Browser-only home personalization

Open **Ask → Customize Home** in the static build. Each household profile has its
own widget order, shortcuts, and bookmarks in that browser’s IndexedDB. The
main Home also renders the saved selections. No Node service, sign-in, or
connection to a PostgreSQL host is required. As with other browser-only
settings, home layout stays in your browser unless you explicitly enable [Home layout sync](BROWSER_RUNTIME.md#optional-home-layout-sync).

- **Widgets:** Current forecast estimate and next seven daily highs, from the
  same Open-Meteo forecast archive used by Home. The widgets label the model
  estimate and distinguish saved responses; they never imply a station
  reading or forecast calibration. The links open the Forecast page. Searches
  and fresh forecasts still require a network connection. **Forecast highs** and\n  **Forecast notices** are optional widgets that open their corresponding Ask views.\n  The former shows a range only with comparable verified history.
- **Shortcuts:** What to wear and recording weather, using browser-supported
  workflows, plus forecast source comparison. The journal shortcut opens the local archive editor.
- **Bookmarks:** Forecast, Wardrobe, Marine, and Ask drafts. Drafts prefill the
  text input, never run as queries. Mobile bookmarks remain available offline
  after the service worker installs. The same included theme catalog and
  per-profile appearance preferences also work offline.
- **Not in the static catalog:** Background forecast checks and push notices,\n  host integrations, and agent-uploaded artwork. The browser
  editor doesn’t offer these as available.

A save checks the previous revision inside a single IndexedDB transaction.
If another tab already saved a newer layout, your stale edit is rejected
rather than overwriting it. Other open tabs receive a profile-scoped change
notice and re-read their own state without polling.
