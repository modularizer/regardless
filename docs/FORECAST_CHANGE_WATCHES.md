# Significant forecast change watches

This first watch compares **one future UTC hour's temperature forecast at one exact location**. It uses Weather.gov's same-location, same-target hourly revisions in the local archive. The user must explicitly enable the watch and choose a threshold (1–20 °C change, equivalent to 1.8–36 °F change). It does not cover other forecast variables or providers.

The worker compares adjacent usable saved vintages. Missing temperature remains missing, and a provider issue older than the current baseline does not replace it. The first usable forecast is a baseline, not an alert; alerts never predate opt-in or arrive after the target hour. Two comparable saved vintages within six hours are required, so a long data outage starts a new baseline. Multiple smaller consecutive changes are not added together. An alert records original retrieval times, issue times when known, prior and current values, the signed change and immutable capture IDs. The notice, deduplication cursor and owner-scoped outbox event commit together.

## Run it

Complete [the initial database setup](LOCAL_ARCHIVE.md). Use a local Weather.gov collection watch plan for the location first. Creating a change watch **does not start new collection**. Then run `npm run forecast:watches -- --once` with `DATABASE_URL` after each normal capture cycle (for example, in your existing cron schedule). Do not create a watch or install a job for anyone without their explicit opt-in.

`createForecastChangeWatch`, `listForecastChangeWatches`, `stopForecastChangeWatch` and `listForecastChangeNotices` use the active personal profile. Notices are durable **in-app inbox records**. This worker does not send email, text messages, browser push, or third-party notifications, and it does not install or start itself. Read initial snapshots on demand or use the owner-scoped `forecast.change-significant` event for purposeful realtime display; the frontend should not poll.
