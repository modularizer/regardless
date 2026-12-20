# Verified daily highs and confidence

After completing [the initial database setup](LOCAL_ARCHIVE.md) and building, a local operator can import checked, measured daily maximum air temperatures:

```sh
node dist/answer-tools/forecast-calibration-cli.js verified-highs.json
```

In the browser-only app, ask for **forecast confidence** and open **Sources & accuracy → Choose verified highs…**. Review the location and number of completed measured days before choosing **Import**. No application server or Postgres is required. The file stays in the selected browser profile; the comparison uses previously saved weekly forecast receipts, not reconstructed forecasts. There is no background collection.

For hosted mode, set `DATABASE_URL` to the site's own archive. The file has `location: {latitude, longitude, timezone}` and `days: [{date, measuredHighC, observationSource, evidenceRef, verifiedAt}]`. Coordinates must match the archived forecast coordinates (rounded to four decimal places), timezone must be an IANA zone; dates are local `YYYY-MM-DD`, and `verifiedAt` is an ISO timestamp after the complete local day. Supply 1–120 entries per file. Use a source label that is safe to show in the blend. Keep instrument identifiers, IDs, records and any private URLs in the operator-only evidence reference, not in the label. Exact re-imports don't duplicate entries; conflicting entries stop the whole import.

Use a co-located weather station's checked daily max covering **local civil midnight to the next local civil midnight**, including 23- and 25-hour days, or an explicitly checked maximum from a continuous logger that covered that full window. Reject reporting periods using UTC, standard time during daylight time, observation-time days, or missing coverage. Never use an isolated hourly reading, a model/reanalysis high, a nearby station called exact, or today's running maximum. Import requires the operator to verify the source; the CLI checks timestamps and bounds, not the station's actual provenance or data completeness.

Each upcoming day's daily high is the maximum of all its predicted hourly temperatures. To estimate blend uncertainty, Regardless replays the same weighting policy at the same local clock cutoff and whole-day lead on verified days, with the same available sources and winning weight assignments. It uses only captures fetched by that cutoff and no more than a day earlier, and skips incomplete hourly forecasts. Same-date candidates are chosen before looking at observed errors. The latest 120 verified days within 366 days are eligible. Historical error can include mismatch between hourly forecasts and continuously measured peaks.

With 24 calibration days and at least 8 newer test days, the range targets roughly 80% coverage using a ranked historical absolute-error radius. The latest quarter (at least eight days) is held out chronologically; results show sample counts and actual held-out coverage, not a guarantee. Severe undercoverage withholds the range. Recent dates can be correlated, and changing the weighting policy after inspecting these same dates can bias retrospective validation. Weather outside the historical conditions can perform differently. Model disagreement is separate and is never reported as confidence. If no comparable records exist, or for feels-like temperatures, the app reports insufficient evidence.
