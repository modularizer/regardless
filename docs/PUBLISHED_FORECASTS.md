# Published forecasts

**Weather.gov** uses the [National Weather Service public hourly forecast API](https://www.weather.gov/documentation/services-web-api), resolving coordinates to an NWS office's hourly public forecast. This is an official published forecast product, not extraction from HTML, not Google Weather, and not a raw model. Confirm coverage for the requested coordinates. Hourly temperature and single-value wind speed are comparable with the main explorer. Precipitation probability is retained but is not precipitation amount. No historical backfill or permission to scrape other providers is implied.

To archive this source, apply migration 0012 and run the ordinary local capture command with the explicit switch:

```sh
npm run archive:collect -- watch.json --weather-gov
```

Saved captures label each receipt by source, preserve the original source payload plus its forecast update time, and deduplicate repeated versions independently from model forecasts. This command is not a schedule.

In the hosted Home card, select **… → Forecast source → Weather.gov** for the National Weather Service published forecast. Its exact hourly values form the daily summary; today and the last covered day may have partial hourly coverage. No station observation, precipitation amount, snowfall amount, or gust is invented from the forecast text. The ordinary measurements and estimate rows stay separate. Daily lead rows use actual Weather.gov captures on their retrieval days, including the receipts collected by the command above; they do not invent past predictions or substitute another source when no capture exists. The hour-by-hour strip is available, but use the daily grid for Weather.gov forecast history. Browser-only mode does not request Weather.gov directly.
