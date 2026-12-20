# Browser-only marine, sky and environmental records

The static build runs the same provider parsing and day views as the hosted service. Public results are committed through the provider archive before use. It does not send weather queries through Regardless or bypass browser access controls.

| Feature | Browser behavior |
| --- | --- |
| Air quality, wildfire, surface, storm, archived warnings and earthquakes | On-demand queries; a captured day's last saved result can be opened without contacting a provider. Missing sources stay missing. Empty warning and quake captures are not substituted for missing data. |
| Marine model and NOAA tide products | **Save** keeps a private archive entry. The entry refers to the compressed provider receipt rather than storing a second copy of the response. **Saved** re-normalizes that verified original response without fetching it again. |
| Sun and moon | Calculation and explicitly saved day history work without internet access. |
| NOAA aurora | Browse the live grid or save it with its original valid and retrieval time. Historical maps select the requested point from the saved grid. Save non-sightings as well as sightings; observations are private to the selected local profile, separate from the forecast model. |

Saved browser views use device-local IndexedDB. The optional forecast-archive sync does not transfer these saved-view indexes or personal aurora notes. This implementation does not schedule browser polling, upload an archive, import the host's private weather records, or depend on a connected Regardless host.

## Evidence and limits

- Chromium on a static origin normalized a real NOAA SWPC aurora grid and a live USGS earthquake catalog response. It could read sample successful cross-origin responses from Open-Meteo marine and air quality; NOAA CO-OPS; USGS water data; NASA EONET; and Iowa Mesonet warnings and reports.
- A Chromium run with a static file host and fixture provider responses verified marine and NOAA tide capture, persistent IndexedDB, checksum-protected replay offline, idempotent saves, ephemeris, and profile-separated aurora observations. No Node or PostgreSQL service handled the fixture run.
- A complete live marine query timed out from the verification environment; some surface and environmental subfeeds were also unavailable on specific app requests. Live access varies by provider, path, location, date and deployment origin. A readable response on one provider URL is not proof for all products.
- Private image collections and historical imports stored on the optional host are not automatically available in the browser. Browser-only mode does not receive requests as a hosted MCP server or continue unattended collection after the browser is closed.
