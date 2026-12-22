# Capture your own forecasts

Use a private, dedicated PostgreSQL database. The explorer's live and historical views require the provider archive described below, but do not require a watch list. This archive stores Open-Meteo forecast responses, plus Weather.gov hourly forecasts when you pass `--weather-gov`; the opt-in watch list is managed by the host owner, not by browser profiles.

1. Set `DATABASE_URL` in the shell, then initialize a new, empty database from the repository root. This is not an upgrade step for an existing archive:

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f db/migrations/0001_initial.sql
   ```

2. Create a private watch file with locations you want to collect. For example, use the coordinates returned by the city search for New York:

   ```json
   [{ "latitude": 40.7128, "longitude": -74.0060 }]
   ```

   Watch coordinates are rounded to four decimals and deduplicated. Use city centers or other non-sensitive points. The current collector allows up to 20 entries per invocation and fetches one 12-day, six-model response per place.

3. After building the app, run `npm run archive:collect -- /path/to/watch-locations.json`. If useful, schedule the same command from the repository with your existing cron/systemd setup, no more often than once an hour per watch list. Keep secrets in the service environment, not in the watch file or repository. Removing a location stops future capture without deleting old records. Monitor the command output and upstream quotas; failures on one location do not prevent the others from being attempted.
4. Start the loopback-only app with `npm start` or `npm run dev`. Configure your collector to use this same Compose database. Pick the same location and date, then **View → Saved captures**. The dropdown shows the newest matching captures, up to 30. Each is labeled by when this instance retrieved it, not when a model ran. This view never substitutes today's prediction if no capture exists.

Raw responses are retained with a SHA-256 checksum and normalization version. Each successful check retains its own source and check time. If forecast values and valid times match an existing version, the receipt references that version instead of storing another copy. Corrections with changed forecast data are separate immutable snapshots, and receipts and outbox events are transactional. This is one owner's archive, not a multi-tenant service. The archive HTTP endpoint requires a loopback Host header, rejects cross-site browser requests, and does not listen on a public interface. Do not publish access without a separate authentication and location privacy review. A background dispatcher, alerts, backup policy and automatic database migration are not configured by this change.

The collector also records [modeled air quality and reported fires](ENVIRONMENT.md) for the same watch list. The baseline includes the webcam schema; webcam capture uses its own optional command.

**Database read models.** `forecast_version_receipts` includes every check plus a fallback for legacy versions with no checks. `forecast_version_payloads` exposes immutable versions with their saved payload. `archived_forecast_versions(...)` filters by owner, location, valid window and retrieval window before limiting versions per source. Both the current and weekly forecast views use it. `raster_frame_catalog` lists frame metadata without reading image bytes. Views use invoker permissions; API reads still bind the authorized owner explicitly. Provider normalization and presentation stay in the app.

### Collection plan in Home

To show an operator-configured collection plan in the local **Locations** sheet, set `REGARDLESS_COLLECTION_WATCH_FILE` in the web service environment to the same JSON file used by the collector. This read-only view lists configured places, not verified running jobs. Favorites are separate, browser-local, and can be downloaded as a starter watch file; saving or moving a favorite does not start collection or edit the operator’s plan. The map requests the tiles currently in view from OpenStreetMap only when Locations is open. Nearby station labels use the National Weather Service catalog where available.

### Preload historical weather

When `REGARDLESS_COLLECTION_WATCH_FILE` points to a readable watch plan **inside the web service**, the host starts warming PostgreSQL in the background. Add a `"timezone": "America/New_York"` field to a named location to avoid a timezone lookup. Browser favorites and GPS permission do not enroll places. Set `REGARDLESS_PREWARM_HISTORY=0` to disable prewarming without changing the watch list.

For Compose, mount your existing private watch plan read-only in the app with an override and set `REGARDLESS_COLLECTION_WATCH_FILE` to its in-container path. Only the same owner-configured places are used; put no watch files or coordinates in version control.

The worker reads the same calendar-year buckets as Ask. It works newest-first back to 1940, as available: observed snow (including eligible measured storm reports), rain, precipitation, daily highs/lows, wind and gusts, plus separate historical weather estimates. Only one bucket is collected at a time; requests reuse saved PostgreSQL responses, and failures retry with backoff. A restart keeps everything already archived. Provider coverage differs by place and date; prewarming cannot invent missing observations or forecasts.

`weather_daily_history` exposes typed daily snowfall, rainfall, total precipitation,
high, low, wind and gust columns, with source and measured-versus-estimated provenance.
Observations at different stations are not added together; station wind and gust are NOAA fastest 2-minute and 5-second daily readings respectively.
ERA5 wind and gust are separate historical estimates. `weather_day_blocks`
tracks which yearly provider buckets were checked, independently of whether every
date has a reading. Raw provider receipts remain archived separately. The indexed
snowfall lookup must fill an unchecked newer bucket before declaring an older match.

### Provider response archive

The local PostgreSQL service is required for weather reads, even when optional private collection is off. The live forecast, historical model runs, Weather.gov, marine, aurora, air quality, storm and station providers read existing archive receipts first. A new response is gzip-compressed and stored losslessly with its SHA-256 digest, source provenance, retrieval time, and a distinct receipt, then loaded from PostgreSQL before normalization. An identical payload can share storage but never erases or replaces a retrieval receipt. Both failures to access the database and failures to write stop weather data from being served from that source. There is no in-memory response cache or fetch-through fallback.

Run `npm run setup` again after updating (or rebuild the Docker service) to add the provider tables to a recognized existing database. Fresh installs still use one baseline and no tables are reset. `ENABLE_LOCAL_ARCHIVE` controls separate private collections, not the required provider archive.

The browser may still load static OpenStreetMap cartography from its provider; it is not a weather dataset served by Regardless. Street-address autocomplete is non-weather geocoding; any forecast request made to resolve a place's timezone still uses the forecast archive. Provider metadata preserves non-secret forecast parameters and hashes the original request rather than retaining URL credentials or arbitrary query text. Existing reviewed weather records, webcam images, and device observations use their existing database tables.

Ask supports SQL-backed `/stats/sum/rain/in/past/last-year`,
`/stats/max/high/f/past/this-year`, and
`/stats/count/wind/gt/10/mph/and/rain/gt/0.25/in/past/last-year`.
These choose one station reading per metric/day before aggregating. Count uses
only days with comparable readings for all referenced metrics. Rainfall excludes
daily totals when measured liquid rain cannot be separated from snowfall. Missing
source/year windows are checked against providers before SQL runs (up to eight on
demand); large cold ranges rely on background prefill for configured places.
`/past/estimates` uses ERA5 explicitly instead of combining estimates and measurements.

The private thermostat and Home Assistant connection tests also archive the normalized reading before showing it. These setup checks don’t add a device to scheduled collection or to its normal sensor history.

### One Compose archive for normal and development mode

`npm run dev`, `npm start`, and `reg start` all run the same `regardless` Compose project. Only the app container’s command and source mounts differ. They use the same `db` service, socket, and `regardless_db-data` volume. There is no host PostgreSQL or alternate Docker project fallback on these commands. Use Ctrl+C or `npm run stop` to stop the containers without deleting stored data. Previous host-managed clusters and isolated Compose volumes are left intact but are not adopted automatically.

### Backfilling existing response archives

Host startup indexes supported snapshots already in PostgreSQL, without calling
providers or changing original response bytes. The background job resumes after
restart. Set `REGARDLESS_STRUCTURED_BACKFILL=0` to disable it. The searchable
`weather_archive_values` table stores one row per preserved value (subject, source
context, metric, unit, value, valid date/time, issue time where actually known,
and lead/model where supplied). Use `weather_structured_archive_receipts` to link
values back to each receipt rather than counting duplicate response bodies as
new facts. Inspect `weather_structured_archive_progress` for indexed, empty,
unsupported and failed archived payload counts. Unknown local UTC offsets
remain null in `valid_at`; the original wall-clock timestamp is preserved.

This version handles Open-Meteo time-series envelopes, NOAA daily summaries,
Weather.gov station observations and hourly forecasts, and Iowa Mesonet ASOS CSV, including older
structured forecast captures. It does not normalize other archive formats or
change existing chart/Ask readers to use these intraday rows yet.
