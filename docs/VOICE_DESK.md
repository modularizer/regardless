# Voice desk and agent views

Open **Ask Regardless** and tap the composer mic once. In a voice session, the final transcript is submitted directly without opening the keyboard. A supported local voice reads the result, then listening resumes. Say **stop listening** to end the session or **pause** to hold the mic. The session ends if you leave or hide the page, and the mic pauses after repeated silence or a recognition error.

On-device recognition is preferred. If it is unavailable, the optional browser speech service can hear the conversation only after explicit session consent; it may send audio to the browser vendor. Standalone dictation still asks per turn. Actual browser and device support varies; Regardless does not provide a background microphone or cloud speech engine.

For outfit logging, say what each named household member wore. Regardless reads back the draft and waits. Say **save both outfits**, **cancel**, **repeat**, or a correction such as **“Actually Maya wore a blue rain shell.”** A bare “yes” never saves. The screen is an illustrated review with optional tap-to-edit, not a required step. If you leave out the time on a past observation, you can answer with it in the next turn. Check-in creation and source setup still have their own review flows; those aren’t voice-only yet.

Try “What’s the forecast tomorrow?”, “When is sunset?”, then “What about tomorrow?”. Other views include past weather, outfits, historical snow forecast verification, local trail logs, the NOAA aurora outlook, and weather observations. Follow-up context is bounded to supported date/lead changes. Animations use a condition supplied by the forecast where available and respect reduced motion. A neutral background is used when weather is unknown; illustrations aren’t camera views.

“Record that it was 38 degrees Fahrenheit and I wore a fleece” opens a draft. Choose **Save observation** to write it. “Remind me to check the snow tomorrow at 8 AM” opens a one-click private check-in draft. **Show my check-ins** shows due and upcoming items. Check-ins live in the app and do not send push notifications. Complete [the initial database setup](LOCAL_ARCHIVE.md) for check-ins.

## Let an agent show something

**Connect an agent** creates a private per-tab session with separate viewer and agent keys. A trusted local agent reads the manifest at `GET /agentCapabilities` (board ID and agent key headers), queries or drafts via `POST /agentTool`, and sends `{id,display}` to `POST /agentBoardPublish` with the agent key. `display` is a validated title plus a short array of typed blocks: text, metrics, list, or numeric series. The page updates via authenticated server-sent events, without polling. Agent-created weather drafts appear as an approval card; publishing views does not execute code or save drafts. Keys expire after 15 minutes and can be revoked by disconnecting. Keep pairing keys in the trusted runner rather than posting them to other services.

For binary server rendering, `POST /agentVisual` with `{boardId,visual:{format:"gif",condition:"snow",isDay:false,title:"Snow at dusk"}}` (or the dedicated gateway bearer key) returns media bytes. Formats: `svg`, `png`, `gif`, `mp4`. The renderer accepts only structured parameters, has bounded output, and labels visuals as illustrative. GIF and MP4 animate and use local FFmpeg; no external renderer is used. The UI toolkit is ready for trusted agents with HTTP access; hosted native MCP clients need the [connection guide](AGENT_CONNECTIONS.md).

**Add a source** opens Source Studio. Paste a direct link to choose an appropriate setup flow. Camera links prefill the analyzer; a forecast website link can prepare a reviewed recipe after confirming permission. Neither step silently starts scraping, connects a provider, or schedules a job.

### Cron and wakeups

To run a check-in worker, complete [the initial database setup](LOCAL_ARCHIVE.md) and set the same `DATABASE_URL` as the archive. In cron, invoke `npm run checkins:wake -- --once` on the archive host each minute (use an absolute working directory and prepare the environment outside the command); or run `npm run checkins:wake -- --watch` as a service. A missed wake is found on the next run, and locking prevents duplicate wake events across workers. Waking does not complete a check-in. The worker writes a private, durable outbox event; it does not send push, start a chat or run arbitrary agent commands. No cron entry is installed automatically.

### Reuse a view or analysis

Through `agentTool`, use `register_definition`, `list_definitions`, and `run_definition`. A view defines typed card blocks. An analysis declares scalar parameters, binds them to one supported read-only archive tool, and can link an approved view. No SQL, expressions, arbitrary URLs, or executable plugin code are accepted. The owner can review and approve draft definitions in **Connect an agent → Review registered views and analyses**. Analyses return real tool data separately from the linked static view; linked views do not invent or interpolate results. Complete [the initial database setup](LOCAL_ARCHIVE.md).

A custom report is another typed board block, `{type:"report",heading:"…",spec:{title:"…",theme:"forest",fields:[…]}}`. Fields include labeled choices, bounded scales, numbers or short text. The agent supplies schema and theme; the browser builds the step-by-step UI. Only an explicit **Save report** writes values to the local archive, with the exact field definitions preserved. Complete [the initial database setup](LOCAL_ARCHIVE.md).

The weather card block `{type:"weather",heading:"Evening showers",condition:"rain",isDay:false,detail:"Forecast source and valid time"}` changes both the response scene and desk backdrop. It is still an illustration, not proof of weather. For a cron starting point see [the example crontab](../examples/regardless.crontab); it only wakes check-ins by default and does not run untrusted code or send notifications.

### Art for custom reports

Open `/report-art.html` for a visual catalog. Search by subject and category without loading hundreds of previews at once. Agents discover the version, counts and tool name under `GET /agentCapabilities` → `screen.reportArt`. Call `search_report_art` through the agent API or MCP with optional `{q, kind, category, offset}`: `kind` is `icon` or `illustration`, and each response returns up to 24 assets with `nextOffset`. The full local metadata only index is `/report-art/index.json`. Original IDs still work; expanded icon IDs start with `lucide-`. The library includes the bundled Lucide collection plus original field icons, and 16 landscape families each illustrated across eight weather and lighting editions in addition to the original scenes. [Lucide](https://lucide.dev/license) is included with its upstream ISC and MIT notices in the distributed sprite files.

Use `art: {icon?, illustration?}` on the report or on any field. For a choice field, optionally add an `optionArt` array in exact option order. Use a `null` entry for any undecorated choice. For example:

```json
{
  "title": "Snow before breakfast",
  "theme": "sky",
  "art": {"illustration": "alpine", "icon": "snow"},
  "fields": [
    {
      "id": "cover",
      "label": "What’s on the ground?",
      "kind": "choice",
      "options": ["Bare ground", "A dusting", "Snow cover"],
      "optionArt": [{"icon": "trail"}, {"icon": "snow"}, {"icon": "mountain"}]
    }
  ]
}
```

Labels are still required and remain readable without art. Use illustrations for context, not as evidence that a condition occurred. Old reports need no edits and saved answers are still the exact choice labels. Art references never accept URLs, uploads, HTML, or user-provided SVG. The archive requires no new migration for this optional presentation metadata.

### Personal themes and media overrides

In Ask, open **+ → Appearance**. Choose from twelve themes, then optionally change the accent. Preferences are stored independently in each browser profile; Regardless does not have roaming user accounts. The same palette changes Ask chrome and any report without an explicit theme. A report can override its own appearance with `spec.theme`, using a preset ID or `{"preset":"plum","accent":"#ee9dca"}`. Its selection is saved as part of the report spec, not as a new personal default.

For **SVG, PNG, GIF and MP4**, `POST /agentVisual` accepts a `visual.theme` override with the same schema. Precedence is explicit theme → paired browser's current preference → the operator's `REGARDLESS_RENDER_THEME` (preset ID, optional) → `forest`. For a paired browser send its `boardId` and `X-Regardless-Board-Key`, even when using the remote gateway bearer token. The browser updates its own active board with the private viewer key; an agent's one-off override cannot change the default. The authenticated capabilities response lists all presets under `render.themes`.

For agents that need only one card or chart, see [server-rendered components and GET recipes](SERVER_RENDERING.md).

### Forecast questions

- “What is happening now and what did forecasts say for this hour?” shows the latest verified temperature beside real earlier forecasts for the selected local hour. An older observation is not treated as this hour’s measured result.
- “How have forecasts for the next seven days evolved?” shows current and archived daily highs for each provider or model; tap a date for its saved versions. “How do forecast sources differ this week?” compares the available current highs for that same date and location. Partial days and missing archive captures are not replaced by forecasts from another source.
- Use **Feels like** on either view, or ask for that measurement explicitly. Forecasts use Open-Meteo's named-model apparent temperature where provided. Locally logged feels-like observations are marked as reported. Air temperature and old captures without apparent temperature are not substituted.
- “Notify me if tomorrow’s 3 PM forecast changes by five degrees Fahrenheit” proposes a Weather.gov air-temperature watch. Say **save** to enable it. The collector and [forecast watch worker](FORECAST_CHANGE_WATCHES.md) must run separately. Matches appear in the in-app **Forecast notices** inbox, not as push, SMS, or email.

For “Show the blended forecast and its confidence” or to configure conditional source weights, see [forecast confidence and source trust](FORECAST_CONFIDENCE.md).
