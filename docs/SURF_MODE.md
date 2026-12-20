# Surf forecasts

Select the wave icon at the top of the weather card. It finds the nearest public coastal beach in the bundled [U.S. beach index](../resources/surf/README.md) by straight-line distance, without changing your normal weather location. An Ask request for a specific place still uses the place you asked for. The week shows peak **offshore significant wave height** and the period associated with that peak. Select a day for primary swell, wave direction, water temperature, air high, wind and gusts. These model heights are not estimates of breaking surf at a beach.

- [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) supplies offshore wave and sea-state model predictions. Its modeled sea level (MSL) is separate from predicted tides.
- [NOAA CO-OPS](https://api.tidesandcurrents.noaa.gov/api/dev/) supplies predicted high/low tides (MLLW) when a station is available within 30 km. The station name is shown; it is not the tide at every nearby break.
- The [Water Quality Portal](https://www.waterqualitydata.us/webservices_documentation/) may supply dated coastal samples near the location. Water clarity (turbidity or Secchi depth), bacteria, and pollution-related sample results are separate from forecast data. “No recent samples” and “unavailable” do not mean clean or safe, and the samples are not a closure feed.
- [Magicseaweed joined Surfline](https://www.surfline.com/surf-news/msw-joined-surfline/182111). [Surfline does not offer a public forecast API](https://support.surfline.com/hc/en-us/articles/13883685219227-Does-Surfline-have-a-forecast-API). Regardless does not fetch its private endpoints or treat offshore wave heights as a substitute for licensed beach-break estimates.

## Structured storage

The hosted endpoint checks PostgreSQL first. Responses pass through the existing provider archive, then write typed rows by dataset and valid time. `surf_series` records source, kind, grid or station coordinates, datum and archive receipt; issuance stays null when the provider does not supply it. `surf_readings` contains numeric SI columns and is queryable through `surf_readings_with_provenance`. `surf_water_samples` keeps monitoring location, sampling date, analyte, unit, value/qualifier and the source receipt. Original payloads are retained separately. Saved retrievals can be compared without pretending their retrieval time is a model issue time.

The view currently shows the latest seven days, not a populated historical surf grid. The additive migration runs on archive initialization; it does not reset or retroactively backfill existing archives.
