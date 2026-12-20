# Weather answers, without a required agent

The standard explorer, location picker, saved records, and sensor setup remain available. The **Ask about the weather** page opens from the explorer using its selected place. Common questions have direct controls as well as typed questions. If the browser reports on-device speech recognition is already available, the mic can fill in the question; the app does not fall back to remote browser recognition. The first cards cover outfits, past weather, and snow forecast verification. It isn't a general-purpose hosted chat or an always-listening voice agent.

- **What should I wear?** Use your local observation log to find a comparable outfit you rated *just right*. It excludes layers you took off and shows the observations rather than inventing an outfit. If temperature is omitted, it tries a near-current forecast for the chosen place; the result labels that source and hour. Match temperature, and when supplied, activity, wet/dry conditions, and wind. There is no recommendation without a comparable comfortable outfit. The mannequin previews known garments; exact recorded clothing appears as text.
- **How often does a snow forecast come true?** Counts saved Weather.gov forecasts that mention snowfall at the requested lead (one to seven days) and exact-place, verified local-day outcomes. Samples are at most one per day. A missing outcome stays missing, and no percentage is shown until ten days have both a matching forecast and explicit outcome. This is a historical hit rate for **forecasts that mention snow**, not a snow probability for today and not a measure of false negatives. Snow depth, webcam scene guesses, and model estimates don't count as observed snowfall.

## Prepare local history

Complete [the initial database setup](LOCAL_ARCHIVE.md). To build a corpus, capture Weather.gov regularly with the local collector and record completed days with explicit observed snow/no-snow data. Nothing backfills missing past forecast issues or starts a schedule on install. An operator can use `npm run answer:tool -- import-snow outcomes.json` with documented observations for the selected location, e.g.:

```json
{
  "latitude": 40.7128,
  "longitude": -74.0060,
  "timezone": "America/New_York",
  "outcomes": [
    { "date": "2026-12-12", "snowed": true, "observationKind": "observed", "observationSource": "Owner's daily log" }
  ]
}
```

Each lead uses the latest available snapshot in the 24-hour window ending N×24 hours before the start of the target local day. Observations must be for the same local date and location. The reported interval is a nominal binomial interval; clustered storm days can make that interval overconfident.

## Use the same tools from an agent

`npm run answer:tool -- list` returns a tool manifest with typed arguments and view IDs; it needs no database. `history FILE`, `outfit FILE`, and `snow FILE` call the same functions as the normal website. Run outfit and snow on the local archive host with `DATABASE_URL` set; past weather can read published archives without an app database. The loopback endpoints are also described by `GET /answerTools`. The endpoint for an outfit question requires JSON and the same-origin local request header `X-Regardless-Local: 1`. The outcome-import CLI is separate, owner-only, and not part of the read-only tool manifest.

A trusted agent can compose these calls with other tools and link a user to the Ask view; don't share private outcome or outfit evidence with an external model without permission. No model provider, off-device speech backend, or external agent connector is enabled. Add a tool and its presentation contract here rather than building a new dashboard for each question.

The explorer and log are direct views, not accordion navigation. Tap a selected date, mode or measurement to change it. **Play day** or **Play changes** advances the existing timeline in place without making new requests per frame. The illustrated weather scene follows a labeled source at the selected hour; without an explicit condition it shows a neutral landscape, not an inferred forecast. Decorative animation respects the reduced-motion preference.

## Search past weather by voice or text

Ask for one completed day and a measurement at the selected location. For example, **“What was the measured wind yesterday morning?”** uses yesterday in that location's time zone, local hours 06:00–11:59, and station readings only. Change the interpreted filters on the result without making another model request. Search displays observed station or ERA5-estimated values separately and does not show a reconstruction as a measurement. It does not search another location, an entire season, wind gusts, or snowfall amounts in this first version. The regular explorer remains available.

Typing and browser dictation use the same search. Dictation prefers installed on-device recognition; if the browser supports only a recognition service, use its separately labeled consent action or type instead. The page never starts the microphone by itself. The transcript is editable before use.

Simple queries work with the built-in parser. For unresolved past-weather queries, the app can reuse the same [host-local interpreter that connected chatbots use](AGENT_CONNECTIONS.md#ask-in-regardless-or-let-your-chatbot-call-the-same-search). Optionally set `REGARDLESS_SEARCH_OPENAI_KEY` on the local server and restart it. A user can then explicitly allow the optional [GPT‑6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) interpreter for a question. It receives text and local calendar context, not audio, database results, or separately supplied coordinates. It returns only a validated search or clarification, does not write data, and has a bounded request budget. Model use is not required for editing explicit filters. A local/archive installation does not configure a paid account for you.

## Dictate a personal observation

Use the Dictate action or type an account of what happened. Review the extracted draft and explicitly apply it to the log editor, then Save the entry as usual. Clothes, activity, comfort and stated measurements are optional. If a value or unit is unclear it stays in the note rather than becoming a made-up number. The selected location and time stay in the user's control; the interpreter cannot change them or save an entry.

The browser's transcription and the optional text interpreter are separate. Dictation only fills the text field, and *Review draft* converts confirmed text locally before a subsequent Save. A browser-service dictation choice explains that the browser may transmit audio. See the [Web Speech API behavior](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API). The observation editor's text preview does not contact the optional model by default.

### Exact queries and plain language

Type exact filters in the same Ask field, or ask in ordinary language and use the interpreted query displayed in the answer. Copy it or put it back in the Ask field to tweak and rerun. Exact syntax executes locally without contacting a model. Suggestions use only known filters and values.

```text
date:yesterday metric:wind source:observed hours:06..11 value:>=12mph
date:2025-01-15 metric:temperature value:>=32F value:<50F
date:2025-01-15 metric:precipitation -source:estimate hour:17 value:>0mm
```

`date:` accepts a single completed date or `yesterday`; `metric:` accepts temperature, wind, or precipitation. `source:` accepts observed, estimate, or any. Local hours are inclusive integers 00–23; `hours:06..11` includes hours 06 through 11. Add up to four `value:` comparisons using `=`, `!=`, `<`, `<=`, `>`, or `>=`; all must match. Use C/F, km/h/mph, or mm/in for the applicable measurement. Without a unit, query values use C, km/h, or mm respectively. A query compares recorded samples, not a whole-day summary. Unknown qualifiers or invalid units reject the query rather than dropping filters or asking the model to guess.


## Ask on the weather card

The main page keeps one weather card. Type or dictate in the same field; a result can show a day overview, its hourly weather, a forecast at a specific lead, the existing forecast-history or past-years grid, or a filtered search. The optional model only chooses a validated view and filters. Weather and provenance come from the same archive reads as the grid. Plain requests and exact paths work without a model. To allow interpretation of less literal requests, opt in from Ask’s settings. The host uses the configured question interpreter; the browser-only build uses the existing per-tab model setup. The model receives the question, date context and previous view, not coordinates or weather rows.

The desktop conversation sits alongside the card. On phones, Messages opens the scrollable conversation. A view in a message reopens in the main card; ending the chat returns to the grid. Saved chats are local to this browser and profile, by place. Reopened saved views read current available data for their original filters; they do not keep private copies of archived weather.

Links can be opened directly, or updated by Ask without loading another document:

- `/here/2026-12-18/day-overview`, `/here/tomorrow/hourly/wind`, and `/here/2026-12-18/2-days-out/day-overview`
- `/in/new-york/new-york/tomorrow` resolves the named place, not the visitor’s location. Specify a region or country when names are ambiguous.
- `/address/123-main-st/new-york/new-york/today` uses the app’s existing address lookup coverage. An address in a link is visible to recipients and to the host; Regardless never inserts one automatically.
- `/at/40.7128/-74.0060/yesterday` pins a point. The location dialog’s link icon copies a pinned link; otherwise new links default to `/here` and use the opener’s location or selected place.

The planner cannot call arbitrary functions, change settings or write data. No background polling or new weather-storage path is added.

A previously unknown weather path on the loopback host or in the static app can be interpreted by the configured model and replaced with a validated link. Known routes never use the model. Unfamiliar paths use the current tab’s opt-in or a one-time **Ask AI** click; query parameters and fragments are not sent. Unknown API requests are not rewritten to the weather page.
