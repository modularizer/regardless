# Air quality and fire reports

Open **Air quality & fires** under the forecast chart. It follows the selected target hour. The two sources serve different purposes:

- [Copernicus CAMS via Open-Meteo](https://open-meteo.com/en/docs/air-quality-api) supplies modeled hourly US AQI, PM2.5 and PM10. The values are not local sensor observations. The API's historical data do not tell us when a particular forecast was originally published; the optional local capture archive preserves when we actually collected each response. The icon ring and text use the [US EPA AQI bands](https://www.airnow.gov/aqi/aqi-basics/).
- [NASA EONET](https://eonet.gsfc.nasa.gov/docs/v3) supplies reported wildfire locations. The app lists recent reports within 150 km of the location whose geometry dates fall within the last seven local calendar days up to the selected time. Reporting is incomplete and may lag or be dated only to the day. No reports returned does not mean there are no fires. These are not predictions, incident perimeters, emergency warnings, or evidence that smoke reached your location. If you select a future date, the app does not predict fires.

## Record your own environmental history

Complete [the initial database setup](LOCAL_ARCHIVE.md). The existing opt-in `npm run archive:collect` command then records CAMS air forecasts and EONET fire reports for the same private watch list as the weather forecasts. The underlying payloads and their capture timestamps are saved in PostgreSQL; duplicate replies are deduplicated and new captures generate transactional outbox events. A failure in one source does not block attempts against the others.

In **Saved captures**, **Air quality & fires** uses saved environmental captures that cover the selected date and shows when each source was independently collected. It never substitutes current data or claims environmental responses were collected simultaneously with a weather forecast. There is no browser polling or emergency alert subscription.

When NASA EONET includes a fire's reported area, the fire row opens its **acreage history**. Only values with recognized area units and dated reports are plotted, converted to acres. These are estimates reported for the individual incident, not summed across nearby reports or interpreted as the fraction of land burned. Geography without an acreage estimate stays listed without an area value.
