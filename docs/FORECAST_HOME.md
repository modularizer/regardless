# Forecast Home

`/` is the forecast-first start screen, including for the installed app. The place name opens saved locations. Choose a place using the existing city, address, station, coordinate, or map picker, then save it. Explicitly saved places are kept in the browser under the active household profile. Home displays configured account widgets and shortcuts without an editor on the landing page. No widgets or shortcuts are preselected for a new layout. The detailed explorer, including past dates and archived forecasts, remains at `/explore`.

Home keeps current conditions, the hourly chart and the forecast together. On shorter windows it compresses spacing within readable row limits; when more room is needed, the page scrolls naturally. No separate mode or extra tap is required.

## Recent weather strip

The preceding date sits just before the current date, and every column shows its weekday and calendar date. The side arrows advance one day at a time. Swipe on a touch screen or scroll horizontally with a trackpad. Older dates load without replacing the visible strip; use the date shortcut to jump directly. Select any day to open its drawer in place; **Today** returns to the forecast. Missing days stay empty. Date labels and windows follow the selected location’s time zone.

`GET /homePastWeather?latitude=40.7128&longitude=-74.0060&timezone=America%2FNew_York&end=2026-12-16&count=8` returns up to eight completed calendar days, oldest first. When a suitable nearby station has enough readings, the grid shows measurements with their source. Otherwise Auto may show separately labeled historical estimates, never another city’s readings. The archive browses back to 1940.

## Same-date weather component

Ask “How does today’s weather compare with this day last year?” to open the component in Ask. Enter the question directly in the Home composer.

For another client or agent, call the read-only endpoints:

- `GET /homeForecast?latitude=40.7128&longitude=-74.0060&timezone=America%2FNew_York` returns current modeled weather and seven daily forecasts.
- `GET /homeWeatherAnniversaries?latitude=40.7128&longitude=-74.0060&timezone=America%2FNew_York&date=2026-12-17` returns the anniversary comparison. The optional date defaults to the local date. Response includes estimates for 1, 2, 5, 10, and 20 years earlier and per-metric averages/counts from the preceding ten matching dates. Temperatures are in °C and precipitation is in mm. Absent days or measurements are null, and February 29 never falls back to a different date.
- `/?panel=past&latitude=40.7128&longitude=-74.0060&timezone=America%2FNew_York&name=New%20York` opens the comparison on a selected location. These paths do not use any personal archive data.

The same DOM renderer (`renderSameDateWeather(host, comparison)`) works in both Home and Ask. It draws nothing until requested. It uses [ERA5 via Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api): these estimates describe what the weather was like, not what a forecaster published in those years. Saved forecasts continue to appear separately in the explorer where they exist.

## Forecast history by lead

The grid starts with four date columns and five days of forecast history on
a phone, at a larger readable size. The magnifying-glass controls zoom both
axes together: 3/3, 4/5, 6/7 and 8/10 (date columns/days of history; the
widest view uses seven columns on especially narrow phones). The selected
date stays visible and swipe navigation still reaches all earlier and later
dates. The latest forecast is never moved to the wrong lead to fit the
zoom; when necessary its actual row is retained. Your zoom is remembered
locally, and an explicit history-depth link overrides the local choice.
The controls share the existing top toolbar rather than consuming a separate
forecast row. The date/lead artwork and hit targets retain equal-height rows.
Each density reserves enough height for its actual temperature, icon, wrapped
rain/snow amounts, wind and timing marks, including when some rows are still
loading. A short viewport scrolls normally instead of clipping the details.

The grid icon toggles forecast history beneath the same day tiles, on the same scroll track. With history open, the day tiles become date-only headers. Row 0 is for actual readings or explicitly marked historical estimates, never a prediction. The newest forecast appears on its corresponding days-before row for each future date, with its own provenance. Collapse history to see the compact forecast tiles again. Use **Art / Cells** to switch between the continuous artwork and conventional weather icons and temperatures without changing the date columns. Hover, keyboard-focus, or tap a reading to see a styled weather preview anchored to that cell. Escape or a tap outside dismisses it. The shared forecast paint looks the same as in the forecast workspace. Measurements already loaded by the day strip paint immediately, even if the forecast archive times out. Outlined marks identify estimates; unfinished days do not have actuals.

`GET /homeForecastHistory?latitude=40.7128&longitude=-74.0060&timezone=America%2FNew_York&end=2026-12-16` returns up to eight dates ending on the requested day, their available observations/estimates and source provenance, and NOAA GFS fixed-lead revisions from the [Open-Meteo Previous Runs archive](https://open-meteo.com/en/docs/previous-runs-api). The public endpoint defaults to four past days, today, and the next three; Home uses the visible dates and passes `includeActuals=0` because the day strip already loads the actuals. A lead is the number of 24-hour offsets before the valid forecast hour, not a single model run or a local capture. Temperature highs and lows require a complete local day; midnight-ending precipitation belongs to the previous day. Rows do not reveal predictions from future runs. The top row is blank for unfinished days. Station values and historical estimates are distinguished; an outlined dot marks an estimate.

The text and microphone composer stays at the bottom of Home without overlaying the forecast. It opens the existing Ask answer view inside Home without changing the top-level URL; the question is sent between same-origin views, not embedded in the URL. Dictation uses the browser's speech recognition when supported.
