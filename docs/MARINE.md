# Marine sources

The local Marine sources screen and `npm run marine` record on demand and preserve the original payload, retrieval time, valid times, and source. Complete [the initial database setup](LOCAL_ARCHIVE.md). No marine collector runs automatically.

- [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api): offshore model guidance for waves, swell, sea-surface temperature and modeled sea level. The chosen ocean grid point can differ from your requested coordinates. Its level uses global mean sea level, not a local tide datum. No beach-break or clarity forecast.
- [NOAA CO-OPS](https://api.tidesandcurrents.noaa.gov/api/prod/): choose an explicit station and UTC date for recorded water temperature, measured water level or predicted high and low tides. Level and tide predictions use MLLW. Measurements can be provisional. A station may not provide every product.

Source series do not mix with personal observations. Do not use this archive for navigation or safety decisions. Provider availability, missing fields and forecasts are displayed as such.

CLI examples: `npm run marine -- forecast 44.62 -124.24 3`; `npm run marine -- noaa 9435380 2026-12-15 water_level`; `npm run marine -- list-noaa 9435380`; `npm run marine -- read CAPTURE_ID`.
