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

## Phone weather card visibility

Keep the full Regardless wordmark beside the forecast controls on mobile.
Weather fields keep their per-cell forecast icons visible even when a shared
scene is drawn behind them. Older “cloudy” values show an overcast glyph.
Hourly station temperatures retain the model's sky icon as an explicitly
labeled estimate if no observed sky is known; a numeric-only reading gets a
thermometer rather than an invented weather condition. The sunrise, sunset,
moonrise and moonset row uses the selected place's local times. A dash with an
accessible explanation distinguishes no lunar crossing from missing data.

## Today's graphs on the main card

Today shows one full-width plot immediately below the weather tiles. Temperature
and wind use lines; a single precipitation key covers the bars. Inspect an
hour to see forecast rain and snowfall separately, or the station's observed
liquid-equivalent total where available. No empty fields from the other source
type are shown. Hourly tiles and the graph's hour inspector use one, two, or
three drops/flakes to show increasing rain/snowfall amounts. They use separate
rain and falling-snow scales, retain exact amounts, and never infer a type or
intensity for the undivided station total.
Solid marks are station measurements; dashed lines and outlined bars are
forecasts. The Now line uses the selected place's local clock. Missing measurements stay blank in the readout. Faint dotted bridges connect known endpoints across missing hours or the readings-to-forecast transition, but do not create additional measurements. Observed precipitation is liquid
equivalent; it is not assumed to be rain or compared with forecast snowfall
depth. Tap or use the arrow keys on the graph to read the exact values.

Today opens with exactly one two-hour block before Now and the remaining
visible blocks ahead, including the next day when needed. Swiping left or
right slides the plotted data under the same hour centers; the axes stay fixed.
Taps still inspect individual hours. A past block uses its newest available
station temperature; a future block's icon reflects rain or snowfall
anywhere in that block, while its temperature is the first hour's forecast. Now prefers a timestamped nearby-station reading if it is at
most three hours old, with the forecast estimate as a fallback.

The overview uses independent visual scales and one time axis; the full-size
numeric scales remain in the hour/day details. Both share the time selection,
unit formatting, and location-scoped observation request. Predictions can render from a saved
forecast before the readings return. When a short viewport needs the existing
two-pane layout, the Now pane opens first; the forecast grid remains available
in the other pane. No new periodic requests are made.

`scripts/qa-home-today-graphs.mjs` exercises the actual home UI with controlled
HTTP fixtures: delayed and missing readings, the Now line, exact hour values,
modal reuse, date changes and narrow-screen fit. This does not verify live
station coverage.

On refresh, the home shell waits for its render-critical styles. The summary
reserves the same slots when loading and when populated. The sun and moon
icons, neutral terrain, date headers, local hour labels and Now marker are
visible before the first weather reply. Saved or fresh weather, observations,
astronomical times and forecast history fill their own slots as they arrive.
If there's no location or the forecast is unavailable, the shell shows the
location picker or Retry. The first-paint test delays these replies
independently and checks that the location and sky row stay in place.

Wind direction in the selected hour's detail is shown with the wind speed
(for example, 17 mph SW), not as a circular arrow on the weather glyph.
Mobile Ask shows the sent text and real workflow status above the composer
without reserving space in the forecast. A finished result, question, or error
stays visible until dismissed. The mobile Ask browser test holds both a model
reply and an exact-search tool reply to verify that neither loading state moves
the forecast, and covers success, error, missing configuration, and stop.

The overview labels its temperature ticks on the left and the wind and
precipitation scales on the right. The same temperature bands as the detailed
chart color the line. The plot uses the detail chart's background bands for
darkness, dawn, daylight and dusk, following sunrise and sunset as the
hourly strip scrolls. The Now line and stroke styles mark the split without
a separate label row. The hour readout names the source type rather than treating
unavailable station data as a forecast.

The date strip keeps a light outline around today even when a different date
is selected. Selecting a date still uses the existing filled highlight.

On a narrow screen, a smaller location heading and compact HI/LO labels leave
more room for the full place name. Longer names wrap rather than hiding their
end. The overview plot spans the card edge to edge. The scales include their
units next to their values. The wind unit sits below its scale value so it
does not widen the scale gutter, and the zero baseline is unlabeled. The key
identifies each series without repeating the units. The plot tint stops at
the data bounds and leaves the axis labels on the card background.

The overview uses hourly bins for pointing and touch: both halves of a mixed
rain/snow bar select that same hour and report the original values. The
detail plots retain their existing point selection.

## Progressive first load

The full-card skeleton is used only until a current forecast is available.
After that, real day headers, forecast tiles and the forecast half of the graph
stay usable. Pending station readings and lunar times have their own small
placeholders. The history grid uses placeholders only for visible dates with
an outstanding archive or observation read; impossible forecast vintages
remain blank, available readings render immediately, and finished or failed
reads do not leave those placeholders in place.

Browser location starts with a rounded device point. When the existing
nearby-weather lookup returns a locality, the heading updates from “Near me”
without restarting the forecast or moving the point. The label is remembered
with that device point; a late lookup cannot rename a city selected in the
meantime. If the source has no locality, “Near me” remains the fallback.
