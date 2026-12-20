# Weather landing
Open **Ask** for the selected place. The hero shows a recent nearby reading or, if unavailable, an explicitly labeled Open-Meteo model estimate. The sky and feels-like values in the hero are modeled. The strip beneath compares earlier forecasts for the current hour against an observation for that same hour when available.

## Read the forecast drawing
- **Down:** the local day being forecast, starting with Today.
- **Across:** the local date when a forecast was issued (or retrieved when the provider does not report issuance), oldest on the left. The newest forecast is at right. A ten-day lead window is available for Today, nine days for Tomorrow, and so on. Artwork stops where there is no forecast or archive coverage. The archive uses one immutable version per source per local collection day rather than repeating identical check receipts.
- **Heat / Storms / Cold:** daily highs, forecast precipitation totals (liquid equivalent), or daily lows. Sparklines compare values on a shared scale for the selected metric. Wet periods, high gusts, reported thunder, heat, and cold are detected from hourly model values. Daily totals and highs/lows are withheld if hourly coverage is incomplete. Predicted precipitation amounts are not observed snow depths or a probability of rain.
- **Replay:** each step is one archived issue/retrieval or the latest feed. The timestamp becomes the clock; the target days stay put. The drawn weather band uses the forecast's hourly start and end, and its strength reflects the peak. Adjacent forecasts can move a single comparable band; missing forecast days or split bands do not imply continuous motion. Use the slider to scrub or pause. Reduced motion removes automatic transitions, not the controls.
- **Detection:** default thresholds are 85°F or warmer, 32°F or colder, a wet rate of at least 0.5 mm in the previous hour, a gust of at least 72 km/h, or a provider code for thunder. A multi-day hot spell may include cooler nights; the display distinguishes total span from hours above the threshold. These are discovery thresholds, not official advisories. When coverage allows it, playback can show that model forecasts disagree on overlapping timing. This is not a weather probability or a confidence calibration.
- **Archive coverage:** the screen never manufactures history. New Open-Meteo collections request enough UTC hours to cover the ten local days. Older captures and short-range models may not span that range. Sources without hourly amount or condition fields cannot contribute those weather shapes.

The landing reuses the private archive and current-hour readers. Inspect the data with `GET /weatherLanding?latitude=…&longitude=…&timezone=…`; access and profile scoping follow the local weather endpoints. See [Open-Meteo fields and provenance](https://open-meteo.com/en/docs).

The default **Weather** view includes conditions, high/low, precipitation
totals and wind, when supplied. The heat, storm and cold views zoom in on
one signal. **Clouds** charts mean daily cloud cover and outlines the hourly
runs of at least 60% cloud cover across adjacent forecast dates. An outline
breaks at missing captures and at ambiguous split/merge points. It shows
changes in timing for one place, not a geographic cloud boundary.

**Weather** draws multiple forecast signals together. Rain and snow use the
provider's condition codes rather than guessing precipitation type from
temperature; unspecified precipitation stays unspecified. Sun means a clear
or mostly clear forecast during calculated daylight. Lightning marks forecast
thunder, not observed or precisely located strikes. Colors and textures
distinguish overlapping signals; rounded edges are artwork around the forecast
intervals, not extra precision. Tap any day to view the underlying values.

The drawing follows the forecast intervals without exposing the underlying
cells or their borders. Clouds use soft billowed edges, rain uses streaks,
snow uses specks, and heat, cold, sun, or wind use distinct lines inside the
shapes. The edges between connected intervals are illustrative, not additional
observations. Replay uses the same paint instead of repeated icons.

Use **Day**, **12h**, **6h**, **3h**, or **1h** to change the vertical scale.
Smaller intervals show one target date at a time; use the arrows to move
between dates. The horizontal axis still shows when the forecasts were issued
or saved. Each row uses the source's original hourly forecast for that period:
temperature and precipitation are not divided from a daily total. Forecasts
with incomplete coverage leave the affected quantities blank. During local
clock changes the repeated hours are labeled with their time zones and the
missing hour is not invented.

The overview depicts ordinary weather without numeric labels: temperature
moves from cool blue to warm amber and coral, precipitation adds denser
streaks, stronger wind makes brighter streamlines, and more cloud cover
adds a denser veil. These layers use the source's values for the selected
target interval; they stop at gaps in archived revisions. Select a date or
hour to read the exact source values.

Fainter paint means the forecast was made farther ahead of its target,
not that the weather was weaker or less likely. A later target can be
fainter even in the latest forecast. Lead-time fading uses the chart's day
coordinates in the still view and the issue-to-event interval in replay.

Replay treats the vertical axis strictly as target time. Rain, snow, cloud,
wind, and temperature use textures within their own forecast start and end,
not weather icons stacked above one another. Where rain and cloud cover
overlap in time, the textures share the same vertical span. Only a compatible
primary event can glide between adjacent revisions.

A separate illustrated preview shows the selected weather episode at a
readable size. Its landscape is illustrative, not a camera or map view.
It does not share the chart's axes: the duration marks below still show
the episode's actual hours.
