# Browser-only Regardless

The same forecast and history code runs in both modes. Hosted mode uses PostgreSQL; the optional static build calls supported providers directly from the browser and stores provider responses and capture times in IndexedDB before serving weather. Identical payloads are deduplicated without losing capture history.

On the home forecast, tap an hour for weather details or tap the Today cell to see station readings and future predictions on the same daily graphs. Now uses the forecast location’s clock; missing readings are not filled in with model estimates. On phones, open model selection with the icon to the left of the Ask input.

Forecast snowfall and snowpack are separate provider fields. For complete 24-hour samples, Regardless totals snowfall by the hour it ends, so it compares the same midnight-to-midnight period as snowpack depth; incomplete or ambiguous daylight-saving hours use the provider’s daily snowfall total. The details show both forecast snowpack endpoints and their signed change, even if the increase exceeds the predicted snowfall. A snowpack change is not another forecast of fresh snow. Original archived responses are unchanged.

Daily weather statistics use the same PostgreSQL plan, statements and derived index schema on the host and in the static browser.
The host sends those statements to PostgreSQL. The static build loads an embedded PostgreSQL engine (PGlite) in a browser worker on the first daily-index use.
The normalized SQL tables are rebuilt as needed from the existing IndexedDB provider archive, including downloaded captures; the worker does not replace or erase those receipts.
Visit and use a daily statistic once online to cache the SQL engine. Query coverage remains explicit: an uncached day is not a zero measurement or proof that the observed maximum covered the entire period.
This does not replace unrelated backend-only services or make browser-blocked providers available.

On HTTPS, the static app registers its service worker independently of archive setup. The browser decides whether and when it offers its native install prompt; the app does not open or suppress that prompt.

```sh
npm ci
npm run build:browser
```

Serve `dist-browser/` from a dedicated HTTPS static origin (or use `python3 -m http.server 4173 --directory dist-browser` for local preview).

### Cloudflare Pages

Create a Pages project once, then build with its native SPA fallback and deploy:

```sh
npx wrangler login
npx wrangler pages project create regardless --production-branch main
npm run build:browser -- --cloudflare-pages
npx wrangler pages deploy dist-browser --project-name regardless --branch main
```

Attach your custom domain to the Pages project. Put the self-host tunnel on a different hostname, such as `sync.example.com`, so the static site and server do not share a hostname. Set `public/tunnel.json` to that server origin, set `REGARDLESS_TUNNEL_HOSTNAME` to it, and set `REGARDLESS_SYNC_ORIGIN` to the static-site origin (for example `https://regardless.example.com`, with no trailing path). Do not add a catch-all `_redirects` rule. It replaces real files such as `tunnel.json`. No application server or Postgres is needed. Visit once online so the app shell can be cached; previously retrieved weather can then reopen offline, with saved forecasts marked as such. Fresh weather requires internet access. The archive belongs to that browser profile and origin; there is no automatic sync with Postgres. Browser storage can be cleared or evicted.

### Automatic deployment

Production [regardless.torinhalsted.com](https://regardless.torinhalsted.com/) is served by the Cloudflare Pages project `regardless-git`, connected to `modularizer/regardless` on branch `main`. Its build command is `npm run build:browser -- --cloudflare-pages`, its output directory is `dist-browser`, and it uses Node.js 22 (`NODE_VERSION=22`) on build image v3. Cloudflare's own Git push trigger is off. A GitHub push webhook on the repository (all branches) calls the Pages deploy hook `every-push` for branch `main`. Every push to the repository therefore starts a production build and publishes it to `regardless-git.pages.dev` and `regardless.torinhalsted.com`, including commits with `[skip ci]` or other skip markers. The custom domain's proxied `CNAME` points to `regardless-git.pages.dev`. The earlier direct-upload project remains as `regardless-direct-upload`.

## Sources

Live Chromium checks from a local static origin could read Open-Meteo forecasts, Previous Runs, ERA5, and city search, plus Iowa Environmental Mesonet station observations. NWS points and the U.S. Census street-address lookup lacked a CORS allow-origin header in that test. NOAA Aviation Weather station lookup timed out; its CORS behavior was not verified. Open `browser-source-check` on the actual deployment origin to repeat the checks. The browser build does not route blocked requests through a proxy. Use city search or coordinates if address lookup is unavailable.

## Scope

The browser build uses the same forecast, personal logging, wardrobe, and outfit-matching rules as the hosted build. Weather logs, personal forecasts, household profiles, custom metrics, and wardrobe items and photos stay in IndexedDB. The sky, marine, and environmental views can use browser-readable feeds, with locally saved history where supported. See the [browser environment guide](BROWSER_ENVIRONMENT.md) for the tested sources and offline behavior. Individual providers may be missing or unavailable.

The optional host is still needed for always-on collectors, incoming MCP, hosted agent CLIs, private LAN sensor integrations, browser-blocked sources, shared operations, and media returned from the authenticated agent gateway. Some hosted features that could be ported are not in the browser build yet, including profile-definition sync and advanced wardrobe generation. No CORS proxy or automatic hosted fallback is used. Existing Docker/Node commands and the PostgreSQL volume are unchanged.

## AI without a Regardless server

In **Ask**, enter a history question or an observation, open **Question planning**, and choose **Choose AI**. Exact searches and straightforward requests still run locally without a model. Model help is opt-in for each question.

- **Groq:** Enter your own key from a [Groq free-plan project](https://console.groq.com/docs/rate-limits), or another plan you control. The default is `openai/gpt-oss-20b`; availability and limits are set by Groq.
- **Own endpoint:** Enter an HTTPS OpenAI-compatible `/chat/completions` URL, model ID, and optional key. The endpoint must support structured JSON output and allow the app's origin in CORS. A loopback HTTP endpoint is also accepted for a model running on your machine; your browser may require local-network permission.
- **On-device:** Uses the [browser's Prompt API](https://developer.chrome.com/docs/ai/prompt-api) on supported devices. Its initial model download is optional; after setup inference does not need a network connection.

Keys are held only in the active page. Use a dedicated, limited credential only on a trusted deployment; [Groq warns against exposing general-purpose API keys in browser code](https://github.com/groq/groq-typescript#browser-support). The chosen model receives the question text (and the date for historical lookup), not the saved weather rows, location coordinates from the location picker, or microphone audio. The app validates the model output and retrieves the actual readings itself. A model can suggest how to fill a draft; it cannot save it.

## Compare current conditions and forecast revisions without a server

In **Ask**, try “How have forecasts for the next seven days evolved?” or “How do forecast sources differ this week?” Select a day, a model, or **Feels like**. The comparison uses browser-readable Open-Meteo models and up to eight saved versions of the forecasts captured for this view. It starts filling as you use the comparison; an empty revision list does not mean the forecast stayed the same. Missing hours do not become complete daily highs.

The browser only reads matching, committed forecast requests from IndexedDB. Receipt timestamps are retrieval times, not assumed provider issuance times. Older values stay available offline and are not presented as a live forecast. This comparison does not collect forecasts in the background or recreate past issues from present-day data.

Ask “What is happening now and what did forecasts say for this hour?” to compare available station or personal observations with forecasts saved before the target hour. For air temperature, it can also use previously saved forecasts from the standard forecast view. **Feels like** uses available reported feels-like readings and earlier model feels-like forecasts; an air-temperature forecast is never substituted. Earlier observations can provide context but do not become this hour’s actual. Personal readings use the current household profile.

## Browser-only forecast confidence

Ask “Show my forecast confidence.” Open **Sources & accuracy → Choose verified highs…** to review and import a local JSON file of [measured daily highs](FORECAST_DAILY_HIGH_CALIBRATION.md). The imported days and trust preferences stay in the selected household profile. Exact re-imports are safe; different measurements for an existing day are refused rather than overwritten.

Only earlier, previously saved Open-Meteo captures for that location, local date and lead are eligible. The browser runs the same forecast blend, validated weight learning and held-out accuracy calculation as the host. It won’t turn model agreement, incomplete days, or air temperature used as a stand-in for feels-like into confidence. There is no historical forecast backfill here. If you haven’t used the weekly forecast view long enough to build a comparable archive, you’ll see the blend but no calibrated range. These local verification files and trust preferences do not sync to a host.

## Browser-only forecast change watches

Ask “Notify me if tomorrow’s 3 PM forecast changes by 5 degrees Fahrenheit” and enable the draft. The browser compares successive saved hourly forecasts for the same target and location from **Open-Meteo · GFS**. This shares the hosted threshold, chronology and six-hour gap rules; the hosted watch still uses Weather.gov. The first usable forecast is a baseline, not a notification.

New matching forecasts saved by the weekly comparison trigger evaluation without polling. Ask “Show forecast change notifications” to view the inbox, manually check a watch, or stop it. An explicit check also catches up from recent saved forecasts. Watches and notices are scoped to the selected household profile and stay in IndexedDB. This does not collect weather in a closed tab, send push or email, or sync the watch rules to a host.

## Browser media exports

Open the **Component library** to preview and download SVG, PNG, animated GIF, or MP4 when the browser supports recording that format. The exact same component and full-view SVG layout runs on the host and in the browser. The browser encodes pixels and animation locally. In **Ask**, the download icon on a current-hour or weekly revision chart saves that chart as PNG using the archived values already shown.

Use **Copy render link** in the library or open `render` there. The render options use the same URL parameter vocabulary as hosted recipes, but go after `#` rather than in a server request. For a full view, use the `view` parameter with JSON containing the title and blocks, or open the same JSON recipe as a local file. Explicit theme overrides take precedence over the browser's personal default. Recipes can be opened offline once the app shell is installed. Do not share a recipe link containing private data with anyone you didn't intend to give the data to. No media or recipe is uploaded or sent to the hosted renderer.

Local exports do not resolve authenticated agent boards or return a remote API response. The gallery exports animations of supported cards; it does not export the entire interactive forecast playground.

## Optional weather archive sync

Sync is off by default. To connect your own browser build to your own host:

1. Generate a dedicated token using `npm run sync:token`. Keep the token private. In the host’s ignored `.env`, set the printed `REGARDLESS_SYNC_TOKEN_SHA256`, the static app’s exact `REGARDLESS_SYNC_ORIGIN` (for example `https://app.example.com`), and `REGARDLESS_SYNC_MODE` (`upload`, `download`, or `both`). Restart or rebuild the host; normal database setup adds the table without deleting existing data.
2. If your host is remote, expose only `/api/weather-archive-sync` over HTTPS for the browser. The data service itself can stay on loopback. This does not expose other Regardless endpoints.
3. In **Forecast options**, open **Archive connection** and enter the online server’s 6-digit Google Authenticator code. Setup opens inline below the forecast and never opens by itself on an ordinary visit. The sixth digit submits automatically and weather sync starts in place. The browser remembers the server origin, not the token. An explicit invitation link shows the same inline setup, with the inviter already selected.

This first sync transfers saved Open-Meteo and Iowa Mesonet captures, not profile data, wardrobe, webcams, or personal notes. Location coordinates in weather requests can be transferred. Downloaded captures are usable by the browser forecast and history at the matching location. Uploads stay identifiable as client captures in a separate PostgreSQL table and do not replace the host’s directly captured forecasts. Repeating a transfer is safe: receipt IDs are immutable and payloads are deduplicated. No sync mode deletes data. Transfers are user-initiated; there is no background scheduler yet. Set the host mode to `off` and restart to disable the endpoint.

## Optional private log sync

This is separate from weather-archive sync. The weather token cannot read or upload personal data. Private log sync is off by default and does not change the database schema.

1. Run `npm run sync:token -- --personal`. In the optional host’s ignored `.env`, set the printed `REGARDLESS_PERSONAL_SYNC_TOKEN_SHA256`, the exact static `REGARDLESS_PERSONAL_SYNC_ORIGIN`, and `REGARDLESS_PERSONAL_SYNC_MODE` to `upload`, `download`, or `both`.
2. Explicitly pair one browser profile with one hosted profile. Set `REGARDLESS_PERSONAL_SYNC_BROWSER_PROFILE` and `REGARDLESS_PERSONAL_SYNC_HOST_PROFILE` to their IDs (`self-hosted` for the primary profile). Use the ID of the browser profile being paired. If your host is remote, expose only the required sync endpoint `/api/personal-log-sync` over HTTPS. Restart or rebuild the host.
3. Create a scoped connection link with `npm run connect:link -- --kind personal`, including the paired browser/host profiles and direction. Open it on the weather page and enter the authenticator code. The scope and profile come from the link; the browser does not ask you to configure them again.

Transferred observations and personal forecasts are usable in the receiving app. They retain original timestamps, locations, saved outfit snapshots, and custom measurement labels and units. Repeating sync is safe. Conflicting entries with the same ID are reported and neither version is overwritten. A token grants access to the single configured profile only. Profile definitions and deletions do not transfer. Editable wardrobe items and photos sync separately. No token is persisted, and nothing runs in the background.

## Optional wardrobe sync

Use a connection link with `--kind wardrobe` and the same explicit profile pairing as personal-log sync. Allow the separate HTTPS `/api/wardrobe-sync` endpoint if your host is remote. Items and attached images transfer when explicitly requested; image files may contain original metadata. If both copies were edited after their last agreement, sync leaves both alone and reports a conflict. Removing an item or photo does not remove it on the other device.

## Browser parity checklist

| Area | Browser-only support | What still differs from hosted mode |
|---|---|---|
| Forecast and history | Direct, browser-readable sources, same forecast rules, IndexedDB archive, current-hour, next-week revision, and source comparisons in Ask | CORS-blocked providers need a browser-readable replacement or the optional host. |
| Personal records | Household-scoped logs, personal forecasts, custom metrics, wardrobe and photos, outfit suggestions | Separate optional profile pairing for logs, wardrobe and compatible Home layouts. Profile definitions and record deletions aren't replicated. |
| Trails | Manual condition and grooming reports, GPX tracks, crowd and parking metrics, and photos. Existing stock UI works offline. | Trail sync is opt-in; automatic grooming-feed ingestion still uses the host. |
| Home | [Local layout, shortcuts, bookmarks, and supported weather widgets](BROWSER_HOME.md) | Compatible layouts can sync explicitly. Hosted-only artwork, shortcuts and links are not transferred. |
| AI | Deterministic weather questions, an optional browser or direct model, and local evidence lookups | Host agents, privileged local tools, and incoming MCP are not available in a static tab. [Custom report templates and check-ins](BROWSER_REPORTS.md) use per-device storage; they don’t promise closed-tab alarms. |
| Collection & notifications | Saved weather and forecast notices can be read offline. Forecast change watches evaluate newly saved matching GFS forecasts. | Browsers decide [when periodic work runs](https://developer.chrome.com/docs/capabilities/periodic-background-sync). Guaranteed capture schedules, push delivery after closing the app, and [an incoming MCP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) need a running service. |
| Media & integrations | Local webcam capture, OCR, color analysis, and archived marine and environmental views | Server rendering, protected scraping, scheduled webcam collectors, and LAN devices may depend on host access or a device bridge. |

## Optional trail-report sync

Use a connection link with `--kind trails` and the same explicit profile pairing as personal-log sync. A remote host needs the separate HTTPS endpoint `/api/trail-sync`. The transfer includes GPS tracks with their full coordinates and times, notes, and attached photos with metadata removed. Existing archived reports stay immutable. A missing photo can be copied to its matching report; conflicting contents are left untouched. Nothing syncs until you authenticate the connection.

## Browser webcam capture and instrument readings

Open `webcam-analysis`. Confirm archive permission, add a camera name, credit, and coordinates, then paste a CORS-enabled direct HTTPS JPEG/PNG link or choose **Or import a saved still**. No relay or fallback host is used. Imported stills may be used offline. The acquisition time records when this app saved the frame, not when an imported image was originally taken.

Turn on **Read instrument text** to run the [locally bundled Tesseract.js engine](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md). English OCR assets load only when requested and can be cached for offline use. Frames, transcripts, and results do not leave the browser for OCR. Only clearly labelled readings with units are recorded. Color analysis uses the same decision rules as hosted mode, with a browser pixel decoder and a separate classifier version. Its snow and sky estimates apply to the selected regions, not a weather station measurement.

The original frame is saved in IndexedDB before analysis; saved frames and classifications remain readable offline. Scheduled capture and agent review queues remain hosted. You can explicitly transfer saved frames and deterministic evidence as described below.

## Optional webcam archive, template report, and check-in sync

These use the same private token and explicit profile pairing as **My logs**, not the weather archive token. They only run when you authenticate their scoped connection link.

- **Webcam archive:** Enable `REGARDLESS_WEBCAM_SYNC=1` on the host and configure both paired profile IDs as `self-hosted`. Expose `/api/webcam-sync` over HTTPS if needed. This transfers original image bytes (which can contain embedded metadata), capture location and time, and stored deterministic classifications/OCR evidence tied to the image hash. The source URL and agent reviews are not copied. Existing captures are not moved or overwritten; conflicting camera slots and evidence remain on their original device.
- **Custom reports:** Expose `/api/sync/v1/custom-reports` over HTTPS if needed. Saved report templates and their answers transfer for the paired profile. If the same ID has different answers, neither copy is replaced.
- **Check-ins:** Expose `/api/sync/v1/checkins` over HTTPS if needed. Saved reminders carry their recurrence and completion state. A stale copy cannot reopen a completed reminder, and divergent edits are not silently overwritten. Syncing does not turn the browser into a background scheduler.

## Optional home layout sync

On your own host, configure the same private token, exact browser origin, profile pairing and allowed directions as **My logs**. Also set `REGARDLESS_HOME_LAYOUT_SYNC=1` in the ignored `.env`, restart the host, and allow the separate HTTPS route `/api/sync/v1/home-layout` if needed. Use a connection link with `--kind layout` and its paired profile and direction, then enter the authenticator code in place. It is off by default.

This copies the order of widgets, shortcuts and bookmarks, including bookmark names and saved Ask questions. An untouched device can adopt the other copy. After the two copies agree, a one-sided edit can sync. If both copies changed independently or the host layout uses unsupported links, actions or uploaded artwork, nothing is overwritten or stripped. If two different layouts already exist on the first sync, make the settings match manually before trying again. Theme preferences, uploaded artwork, profile definitions and other personal data are not included.

## Saved radar and satellite imagery

Open **Explore → Records → Imagery** and choose **Save radar** or **Save
satellite**. These explicit actions request a 640 × 420 map near the selected
place from [Iowa Environmental Mesonet’s NEXRAD mosaic](https://mesonet.agron.iastate.edu/ogc/)
or [NOAA’s hourly GOES GeoColor archive](https://satellitemaps.nesdis.noaa.gov/arcgis/rest/services/Other/MERGEDGC_hourly/ImageServer).
The radar preset covers the contiguous United States. The satellite map is
limited by GOES coverage and NOAA’s available history; a missing scan is not
substituted with today’s. The selected weather hour is used when it belongs
to the selected day and is not in the future. Otherwise the app prefers
local noon for past days and a recently completed time for today. GOES uses
the catalog’s actual scan end, which may differ from the requested time.
A blank radar image does not establish that there was no precipitation.

Choose **Save cloud forecast** for a modeled total-cloud-cover map from
[MSC GeoMet’s GDPS](https://eccc-msc.github.io/open-data/msc-data/nwp_gdps/readme_gdps-geomet_en/).
The browser chooses the nearest published valid time to the selected hour
(or local noon) on that date, then requests it with the newest advertised
model run that is no later than the valid time. Both UTC timestamps and the
original PNG are saved before display. A forecast run time is model
initialization, not public release time. GeoMet retains a rolling set of
runs, so older or out-of-range requests can be unavailable; a saved map
stays available offline. This is not forecast reflectivity or observed
satellite imagery. Data source: Environment and Climate Change Canada
([end-use licence](https://eccc-msc.github.io/open-data/licence/readme_en/)).

For other sources, choose **Import imagery** and select a
[`frames.json` manifest](RECORDS.md#radar-reflectivity-imagery) together with
the PNG/JPEG files it names. Each `file` is a selected filename, not a
directory path. Entries can instead name a permitted direct HTTPS `url`.
Select **Fetch and save** to approve the image hosts shown before any
request. The provider must allow reads from the browser app's origin
(CORS); redirects, credentials, and a relay are not used. If a host blocks
the browser, import permitted files instead. One import is limited to 32
frame entries, 3 MiB per image, and 24 MiB total. The browser keeps the original bytes in IndexedDB, deduplicates
identical bytes and frames, and commits the entire batch or none. Change the
Explore location and date to find the imported images; the image's valid
time and coverage determine where it appears.

Both runtimes use the same manifest, provenance, and radar display rules.
Observed radar scans remain separate from modeled reflectivity. The imagery
viewer and imported images work offline after the app has loaded. The browser
does not pull scheduled frames. Transferring saved imagery to or from the
optional host is explicit and off by default.

## Optional radar and satellite sync

Set `REGARDLESS_RASTER_SYNC=1` with the private sync token, exact allowed
browser origin and allowed directions. Set both paired profile IDs to
`self-hosted`, because this archive belongs to the installation, not a
household member. Expose the separate HTTPS route `/api/sync/v1/raster` if
needed. In **Weather sync → Radar & satellite**, choose the primary profile,
direction, and **Sync now**.

Sync copies the original JPEG/PNG bytes, source credit, coverage and original
timestamps. It does not include URLs, local file paths or collection
schedules. A copy can be reopened in **Explore → Records → Imagery** without
the host. Matching frames are deduplicated; conflicting IDs are left alone.
Only sync to a host you control and only transfer imagery you have permission
to copy. If interrupted, already committed frames remain; retrying is safe.

### Automatic shell updates that preserve local data

Static URLs are mutable: Cloudflare Pages deploys revalidation headers rather than a four-hour browser freshness window. A generated release identifier is stamped into HTML and returned by the service worker. During installation the worker fetches required assets with release-specific URLs, checks the HTML release and SHA-256 of every required non-HTML asset, and activates only after the complete new core is cached. A stale or mixed release is rejected without deleting the working shell. Optional large downloads remain on demand.

On ordinary navigation, returning to a visible tab, or reconnecting, the page checks for updates without periodic polling. An untouched page automatically restarts once when the active worker reports a different release, including when activation occurred before the update listener mounted. User interaction defers a restart until the next normal navigation. Weather records, preferences, saved chats, unrelated caches and origin storage are never cleared by upgrades; only older Regardless shell caches are retired. An older page that predates the new listener can need another ordinary refresh after its worker activates, but it must not need deletion of browser data.

Dec 24: a real 390 × 844 Chromium session was served three different release generations on the *same origin*. A normal refresh updated the first, an active typed draft survived the next activation, the next normal navigation loaded the third, and offline navigation retained that version. IndexedDB, local storage and unrelated cache survived. Tests separately reject stale HTML and incorrect code digests. Cloudflare Pages custom response headers: https://developers.cloudflare.com/pages/configuration/headers/

### Normal reload fails while hard reload works

Older static builds could cache Cloudflare Pages' redirects from `.html` assets
and return those redirected responses during navigation. Chromium rejects them
with `ERR_FAILED`, even when the server returns HTTP 200. Rebuild and publish the
static client with the repaired service worker. Use ordinary reload; the new shell is installed before activation and the page updates automatically when safe. Saved weather records remain in IndexedDB. Named pages such as
`browser-weather-sync` also take precedence over the weather-route fallback.
