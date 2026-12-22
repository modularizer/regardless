# Weather models in the static app

The default deployment is static and must work without visitor setup. Do not
require an application server, a sign-in, a key prompt, or a provider setup step
to use it. An optional integration must not become a prerequisite.

Explicit weather search paths can read the forecast or station archive directly.
Open-ended weather questions use the selected provider to plan which tools to
run. Regardless validates the plan, reads the actual weather data, and refuses
to present unsupported weather numbers as results. AI off never selects
another model on its own.

In the Ask model menu:

- **Groq:** the existing browser or host connection stays available. A separate
  browser request in flight is reported as busy, not a Groq rate limit. Invalid
  Groq tool calls can be repaired using a bounded JSON decision; the same local
  checks gate the repaired decision.
- **Gemini:** optional direct-browser testing with an explicitly public build key. No visitor key form, Firebase, Worker, or relay.
- **Cloudflare:** deploy the optional [Workers AI binding](../deploy/cloudflare-ask/README.md)
  on an Access-protected private preview. Regardless checks same-origin readiness
  automatically, or you can set the Worker address under **Connect Cloudflare**.
  There is no inference key in browser code. The static app still works without
  this optional route.

Connecting a second provider does not disconnect the first. Pick a provider in
the same Ask model menu; there is no automatic cross-provider retry of the text
you submit.

For local hourly forecast comparisons, Groq selects the forecast lookup and
the comparison criterion. The app verifies the cited dates and hours, then
formats and compares the readings itself so the model cannot change a number.

For live model QA, verify the app made a real provider request, ran the intended
weather tool, and displayed an answer that agrees with the cited readings.
An exact app search or a fixture validates a different path and is not a
provider pass. At phone size, capture the conversation itself, not just the
forecast behind it.

For simple historical aggregates, Groq selects measured weather metrics,
thresholds and inclusive dates in a typed plan. Regardless validates the plan
against its archive-query grammar, executes it through the existing SQL weather
adapter, and computes the answer and coverage from returned station readings.
Missing days stay missing; comparisons based on partial readings are labeled.
Snowfall aggregates use NOAA daily station measurements, not irregular storm
reports or modeled snowfall. A missing storm-report feed does not block the
daily measurement cache.

On phones, Ask puts the existing interactive weather card first in the
conversation. New messages scroll that card up rather than replacing it.
Research tiles and charts appear under their own replies. When the answer
arrives, the view starts at the latest question, or scrolls farther to keep
the result visible. Earlier weather and messages remain above. Result cards
can open the corresponding date in the weather card above. Saved chats are in Chat settings.
Desktop keeps its separate conversation rail and weather view.

Ask dictation writes into the editable draft without sending it. The mic
shows when it is active. Starting, listening and stopping add no text rows;
only actionable speech or microphone failures show a notice. The dictated
marker is sent to the selected model, not displayed in the draft or chat.

Ask supports a bounded app-action catalog in addition to weather queries.
Common commands (such as “open Knots,” “show me tomorrow,” or “switch to
Washington DC”) run without a model. A supported model can interpret a
paraphrase into the same action IDs; Regardless still checks the request and
uses its normal controls. Questions about how to use the grid, surf, or
settings get guidance from the actual app. “Go back home” preserves the chat.
Named beach forecasts first look for a matching public beach in the shared
coastal index. They still report offshore wave estimates, not breaking surf.

This is not unrestricted automation: there are no model tools for account or
credential changes, unexpected disclosure, enabling notifications, or deleting
data. Added controls should reuse the same handler and be tested through Ask.

## Direct Gemini in an explicitly public-key test build

The direct path intentionally exposes the key in the built JavaScript. It is
not a secret, even when the repository is private. Google [advises against
client-side production keys](https://ai.google.dev/gemini-api/docs/api-key#security).
Use only a dedicated free-tier test project with no billing or unrelated
resources, and be ready to revoke the key. Do not reuse a server credential.

The publisher builds with `REGARDLESS_PUBLIC_GEMINI_KEY` and the separate
explicit opt-in `REGARDLESS_ACKNOWLEDGE_GEMINI_KEY_IS_PUBLIC=1` already present
in the build environment. For the Pages workflow those come from the named
Actions secret and variable, respectively. This does not hide the key from
visitors once built. Never add the value to Git. The static build ignores
`GEMINI_API_KEY`. With no opt-in key, nothing is published or called.

Ask adds Gemini automatically for the configured build; an existing Groq
connection keeps priority, and AI Off is respected. Requests go straight to
Google over HTTPS. No one visiting the site needs to enter a key, sign in, or
configure a provider. Test from the intended mobile browser with an eligible
key and verify planning plus the resulting weather-tool lookup.

Workers AI's direct REST endpoint does not support the same browser-only path:
the cross-origin preflight is rejected. A Cloudflare token in static JavaScript
would not fix that, so the static build does not offer a Workers AI token option.

## WebMCP for outside agents

Browsers with [WebMCP](https://developer.chrome.com/docs/ai/webmcp) can discover
three tools on the Regardless weather page:

- `read_weather_day`: read a day’s forecast or station measurements for the
  selected place, with dates and temperatures in Celsius. Missing data is not
  replaced by estimates in observed mode.
- `open_weather_view`: open the grid, a date, forecast history, or offshore
  waves. An optional public city or beach name uses existing place lookup.
- `open_regardless_screen`: show home, the knot library, or the grid guide.

These share the existing browser/host weather handlers. They initiate no model
calls and expose no private locations, chat history, account data, calendar
entries, or arbitrary execution tool. Results contain only the documented
weather data or status. Tools are registered in the top-level page only, with
no cross-origin delegation. Unsupported browsers keep the normal interface.

Chrome's own WebMCP discovery/execution API can be exercised in a test
browser with its WebMCP flag. This is not an integration with Android's
power-button Gemini overlay; its ability to invoke these tools is unverified.
