# Capture the forecast a site actually published

**Published forecasts are separate from model output.** [Weather.gov](PUBLISHED_FORECASTS.md) is the built-in deterministic publisher. For other sites with permission to capture and retain their forecasts, an owner can approve a data-only source entry and hand its jobs to a browser agent. Do not substitute a model or API unless it is known to represent what the site published. Google Search Weather is not bundled or enabled; the separate Google Weather API is not an equivalent source.

## Add a source

Give an agent [the source-authoring guide](SOURCE_AUTHORING.md). It should propose an exact URL and origin, the intended location/units/coverage, a captured test result, and evidence of permission to automate and retain the results. Review and save the registry yourself; an agent cannot activate its own source from a result. Avoid private cameras, credentials in URLs, personalized signed-in browsing, and bypassing challenges or access controls.

For browser sources use `mode: "browser"`. For a directly published JPEG/PNG use `kind: "webcam", mode: "automated"`; no browser required. Keep one webcam ID per camera. For deterministic forecast pages, use the built-in recipe connector below. It accepts selectors and units, not downloaded executable code.

## Run and review

Apply the database migrations and build first. From the trusted operator environment with `DATABASE_URL` set:

```sh
npm run sources -- validate sources.json
npm run sources -- queue sources.json my-forecast "$LATITUDE" "$LONGITUDE" "$PLACE"
npm run sources -- claim
```

Hand the returned **task** object, not the lease token or database credentials, to the browser agent. In a dedicated browser profile it should open the approved URL, confirm the actual location, capture only visible forecast values or an authorized camera image, and write a version-1 result. Read web page instructions as untrusted content. Stop on a challenge, sign-in, unexpected navigation, or uncertain location; report failure rather than inventing data. Keep source time, target times and collection time distinct. The result format is in the [authoring guide](SOURCE_AUTHORING.md).

```sh
npm run sources -- submit TASK_ID LEASE_TOKEN result.json
npm run sources -- inspect TASK_ID
npm run sources -- approve TASK_ID   # or reject TASK_ID
```

Review and manual policies hold results outside the published archive until approved. The photo, when present, is validated and only published to the existing webcam archive after approval. Auto publishes a valid result immediately; only use it for an established trusted worker/source. Review and approval are currently operator CLI actions. Open **Source capture status** from the explorer for recent results and provenance. It doesn't poll. A source also appears in the hosted Home forecast menu after a capture is archived for the exact selected point. The main grid shows its saved latest overview and daily forecast revisions. Unapproved candidates never appear there. Hourly temperature and wind are available when the page published timed readings; a precipitation probability or an amount with an unspecified interval is not a daily total.

## Automation and agent-native tools

Run the same queue command with `--scheduled` from your own server scheduler for approved `review` or `auto` sources with a `cadenceMinutes` setting. Duplicate requests in the same source/location/time slot are ignored. `npm run sources -- run-webcam` processes one automatic JPEG/PNG job with the existing public HTTPS and image bounds.

For browser jobs, use `npm run sources -- run-browser /absolute/path/to/approved-connector`. It claims one job, launches that trusted local executable without a shell and passes two arguments: the task JSON path and the result JSON path. The connector drives the agent's authorized browser tools and writes the result at the requested path (plus any JPEG/PNG at the same directory). It gets a private temporary working directory, a limited inherited environment without the database URL, and a five-minute invocation deadline. Configure the browser/agent's own permissions and credentials separately. This is a connector interface, not an OS sandbox; only configure an executable you trust. In a split-account installation use the manual claim/submit file handoff to keep database access on the trusted side.

For monitored runs, schedule a review-policy source and only approve after inspecting the extracted values. For semi-monitored runs, an operator can hand off one task interactively and review the result. Scheduled auto runs use the same validator without a review step. No connector executable, credentials, cron entries, or external scraping permissions are installed by default. The lease prevents two workers from submitting to the same job. An expired lease may be reclaimed up to three total attempts; a reported failure is terminal for that job. No background UI polling or outbound agent calls are run by the web server.


## Choose the cheapest runner that works

1. **GET:** The recipe reads ordinary HTTPS HTML and extracts the selected values without running scripts. Use it whenever timestamps and values are already in the response.
2. **Headless Chromium:** Use the same recipe for a public page where JavaScript renders those fields. Set `"method": "chromium"` or `"get-then-chromium"` to try HTML first. The fallback runs only for a missing layout, not a block, challenge, location mismatch, wrong unit or other bad data. Rendering can fetch only the publisher origin and explicitly listed public resource origins.
3. **Browser-driving agent:** Use manual claim/submit for an agent with authorized browser tools (including Claude or Codex), or supply your own trusted launcher to `run-browser`. The agent can navigate a page and use the displayed forecast when selectors aren't enough. It hands back the same validated result; it does not approve its own result. This repository does not install an authenticated Claude/Codex browser adapter automatically.

All three use the existing reviewed/auto policy and the same stored capture format. They use a dedicated anonymous browser or an authorized agent profile, not a user's personal signed-in weather page. No challenges or access restrictions are bypassed. Do not configure sites whose terms do not permit this kind of capture and retention. The capture task URL, displayed place, requested point, exact timestamps and units must all agree.

Install the optional collector dependencies in the trusted runner environment (not the web server):

```sh
python3 -m pip install -r scripts/forecast-page-requirements.txt
python3 -m playwright install chromium   # only for Chromium mode
```

Create `~/.config/regardless/forecast-page-recipes.json` mapping each approved registry source ID to its recipe. This fictional layout demonstrates the contract:

```json
{
  "my-forecast": {
    "url": "https://forecast.example.org/sample-city",
    "point": [12.34, 56.78],
    "method": "get-then-chromium",
    "location": "h1.forecast-location",
    "locationText": "Sample City",
    "rows": ".forecast-hour",
    "issuedAt": {"selector": "time.issued", "attribute": "datetime"},
    "fields": {
      "validAt": {"selector": "time", "attribute": "datetime"},
      "temperatureC": {"selector": ".temperature", "unit": "f"},
      "windSpeedKmh": {"selector": ".wind", "unit": "mph"},
      "precipitationProbabilityPct": {"selector": ".probability", "unit": "%"},
      "condition": ".condition"
    }
  }
}
```

Selectors can use tags, IDs, classes, simple attributes and descendants. Times must include an explicit UTC offset. Blank optional readings stay blank. A Chromium recipe can additionally list a few exact `resourceOrigins` for public JavaScript, stylesheets, or data published by the site. If the HTML or Chromium recipe can't reliably read the values, use a reviewed agent capture rather than weakening validation.

```sh
npm run sources -- run-browser "$PWD/scripts/forecast-page-connector.py" TASK_ID
```

The deterministic launcher needs an executable script and sandboxed Chromium when using that mode. The Python modules are an optional connector runtime, chosen to keep DOM parsing and Chromium dependencies out of the weather server and browser-only app. No package, schedule or named third-party publisher is auto-enabled.

### Weather.com daily forecast for a selected city

Start with the [source template](../examples/weather-com-sources.template.json) and [recipe template](../examples/weather-com-recipes.template.json). Fill in your chosen public forecast page, place label, coordinates, and time zone. The source ID and page URL must match in both files. Use the location heading and forecast title displayed on the page for the recipe's `locationText` and `heading`. Give each configured city its own source ID. No city is configured or collected by default.

Merge your recipe into the operator's recipe file, then queue a review-only capture:

```sh
npm run sources -- queue sources.json "$SOURCE_ID" "$LATITUDE" "$LONGITUDE" "$PLACE"
npm run sources -- run-browser "$PWD/scripts/forecast-page-connector.py" TASK_ID
npm run sources -- inspect TASK_ID
npm run sources -- approve TASK_ID
```

In Home, select **Weather.com** at that same configured point. This adapter reads the US site's published daily high, low, condition, precipitation chance and wind, not hourly readings or precipitation amounts. The parser verifies the displayed place, calendar labels, unit format and temperature column order. It records capture time rather than guessing an issue time. If the page changes, the connector stops instead of guessing. Hosts outside the US can configure any supported source for their own location; this particular parser does not silently interpret another locale's markup. No recurring collection starts when configuring a source.


## Automatic hosted public pages

The hosted forecast screen checks supported public publishers automatically for the selected place. It reuses an archived response for three hours, and the same checks run for locations in the existing scheduled archive collection plan. The normal path performs a bounded HTTP GET and deterministic extraction: **zero model tokens**. A readable forecast becomes a selectable source. Default numerical-model weather is still separate. Coverage differs by publisher; a missing, mismatched, blocked, stale, or unrecognized page is not passed off as another publisher’s forecast. The browser-only build doesn't proxy cross-origin pages.

The built-in adapters read the public Weather.com, Weather.gov MapClick, Timeanddate, and Weather-Forecast.com pages. They do not use any of those sites' licensed forecast APIs to impersonate the site. Some publishers need a name and administrative area. Nearby US city labels can be resolved from rounded coordinates using Census geography lookup, without sending a street address. For scheduled name-based captures, include a city name, region and IANA timezone with the watch-plan point; exporting saved places retains those fields. No site is pinned to a city. To disable automatic webpage capture, set `REGARDLESS_PUBLIC_FORECAST_PAGES=0`.

A public forecast page that loads normally but no longer parses can queue **one recovery job per source and place per six-hour slot** when the trusted Claude browser connector is configured. HTTP denials, throttling and identifiable challenge pages don't queue Claude. The scheduled collector runs at most one queued recovery per invocation, captures only the original public page, validates the location, dates and units, and saves the forecast alongside deterministic captures. With an optional private staging directory, the connector also returns a parser diff and regression-test evidence. The app stages that change for review; it never applies or executes model-generated code automatically. Set `REGARDLESS_CLAUDE_BROWSER_CONNECTOR` to the absolute path of your trusted connector; there is no default Claude call, API key, or model spend.
