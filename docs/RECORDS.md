# Regional capture and weather records

Choose a place with the pin beside **Find city**. It accepts U.S. street addresses through the Census Geocoder (street-range estimates, not guaranteed rooftop matches), global city names, NOAA airport station identifiers such as KSEA, exact coordinates, or a pin on the schematic map. Station selection chooses coordinates; it does not imply that every station's measurements are connected. Address lookup sends the entered address to the Census service. Coordinates stay at the selected pin rather than snapping to the weather model grid.

**Plan regional forecast capture** creates a circular grid around a center. Choose a radius and spacing, preview every point, and download the watch-list JSON. The collector uses the same expansion logic, shares overlapping points, and rejects more than 20 distinct points; it does not collect an entire continuous area. The collector captures primary forecasts first, then attempts each supplemental source subject to coverage and service limits. Run `npm run archive:collect -- watch.json --preview` without a database to see the plan. To record, apply the [initial local archive setup](LOCAL_ARCHIVE.md), then use the same command without `--preview` on the host's chosen schedule.

## What is recorded

- **Snow:** depth from the Open-Meteo forecast or historical model; percent cover independently from [NASA GEOS-FP](https://opendap.nccs.nasa.gov/dods/GEOS-5/fp/0.25_deg/assim/tavg1_2d_lnd_Nx.info) analysis where available. Cover uses the original analysis time, not depth-derived percentages. The NASA analysis adapter is not a snow-cover forecast; combined live responses sometimes time out.
- **River stage:** measured water level relative to a gauge datum from [USGS Water Data](https://api.waterdata.usgs.gov/ogcapi/v0/). Values may be provisional. A gauge height is not flood depth at the selected property and does not establish that a flood threshold was crossed.
- **Fog:** Nearby station observations from the [National Weather Service](https://www.weather.gov/documentation/services-web-api) show measured visibility and explicit [METAR fog codes](https://www.weather.gov/media/surface/WSOH8.pdf#page=102), not fog inferred from low visibility. Coverage requires a reporting station within 35 km; the live station service supplies recent observations, while saved captures can be used for older days. Saved records identify the station that made each capture.
- **Fire area:** when [NASA EONET](https://eonet.gsfc.nasa.gov/docs/v3) supplies dated acreage estimates, a fire row opens the reported area history. Different reports are not combined into a percentage of land burned.
- **Hail, tornado and lightning:** [NOAA/SPC storm reports](https://www.spc.noaa.gov/climo/online/) with [IEM NWS report fallback](https://mesonet.agron.iastate.edu/request/gis/lsrs.phtml), when reachable. Preliminary tornado reports and lightning impact reports can have coordinates and times but are not distinct confirmed tornadoes or a complete strike count. NOAA historic feeds can fail and are never shown as zero on failure. Hail diameter and ground accumulation are independent. Hail warnings can report an expected maximum diameter; WMO conditions and storm reports do not supply predicted ground accumulation.
- **Earthquakes:** [USGS earthquake catalog](https://earthquake.usgs.gov/fdsnws/event/1/) with time, coordinates, magnitude and depth, for events of magnitude 1 or more within 150 km. Entries can be revised; this is not a seismic forecast.
- **Alerts:** [IEM storm-based NWS polygon archive](https://mesonet.agron.iastate.edu/info/datasets.php) retains affected polygons and their validity dates, but not all forecast zones or types. The app can also store manually imported evacuation notices with their issuing source and supplied area. This is not a national evacuation-warning service or an emergency notification channel.

## Owner imports

- `npm run storms:import -- reports.json`: JSON array of authorized records. Each needs `kind` (`hail-observation`, `hail-forecast`, `lightning-strike`, or `tornado-observation`), `source`, `latitude`, `longitude`, `validAt` (UTC ISO timestamp), and `permissionConfirmed: true`. Provide explicitly reported `diameterMm` and/or `accumulationMm` for hail, and an `issuedAt` timestamp for a sourced forecast. Exact ground strikes require an authorized per-strike source; impact reports are never relabeled as strikes.
- `npm run alerts:import -- notices.json`: records with `kind` (`weather` or `evacuation`), `issuerId`, `title`, `source`, `issuedAt`, optional `effectiveAt` and `expiresAt`, `areas`, and `permissionConfirmed: true`. Provide the supplied GeoJSON `geometry` (Polygon or MultiPolygon) or a `matchBbox` in west/south/east/north order for nearby lookup only. The UI never draws match-only boxes as official affected regions.
- `npm run imagery:collect -- frames.json`: georeferenced JPEG/PNG frames with `productId`, `label`, `credit`, `kind` (`observation` or `forecast`), `validAt`, `bbox` (west/south/east/north), `permissionConfirmed: true` and a permitted `url` or `file`. Forecasts require an independent `issuedAt`. Archive output keeps observations distinct from simulated satellite frames. URLs are direct snapshots, not videos; provider permissions and capture cadence are operator controlled. No live frame source ships enabled.

## Storage

Weather and environmental payloads are losslessly gzip-compressed when smaller. Existing plain-text records still read without rewriting. Each successful check has its own source and time, and identical forecast versions can be reused even after an intervening change. Actual model issue times, forecast target times and measured times are not replaced by check time. JPEG/PNG bytes remain original and share deduplicated blob storage between webcam and raster archives. The importer retains only authorized material; this app is not a source of public data sharing by default.

### Radar reflectivity imagery

Choose **Records → Imagery** for an archived frame at the selected place/date.
No image is not evidence of clear conditions. Records here are owner-imported,
not a live radar feed, navigation aid or warning service. The archive does not
interpolate missing scans, infer source times, or turn precipitation-rate
forecasts into “radar.”

Use `npm run imagery:collect -- /path/to/frames.json` after building and
initializing the database. Radar inputs must be geographically registered EPSG:4326
PNG rasters without labels, terrain or basemaps folded into the pixel colors.
The operator must confirm recording permission, correct provenance and bounds,
retain the original upstream metadata, render unsupported pixels transparent,
and supply the applied reflectivity color bins as increasing lower bounds in
dBZ. A pixel may also be transparent below the lowest rendered threshold.
The importer checks types and timing, not upstream provenance, coordinate
registration or whether the colors match the manifest. Legend data cannot be
recovered from arbitrary upstream screenshots.

- `nexrad-base-reflectivity` + `kind: "observation"`: regional, radar-measured
  base reflectivity from a named [NOAA NEXRAD station](https://www.ncei.noaa.gov/products/radar/next-generation-weather-radar).
  Use the source scan timestamp as `validAt`; provide no `issuedAt`. Set
  `radar.station` to the actual station ID.
- `hrrr-composite-reflectivity` + `kind: "forecast"`: synthetic composite
  reflectivity from [NOAA HRRR REFC surface output](https://nomads.ncep.noaa.gov/gribfilter.php?ds=hrrr_2d),
  not a measurement or extrapolated radar scan. Set `issuedAt` to model
  initialization and `validAt` to the product's target time. Both can be known
  independently of retrieval time. Only import lead hours actually available
  in that cycle. Do not use a station ID. A +0 model analysis remains a model
  product, and measured base reflectivity and model composite reflectivity
  differ in vertical sampling.

Example for a locally prepared forecast image (dates and palette illustrate the
format, not an upstream retrieval or a recommendation for NOAA colors):

```json
[
  {
    "productId": "hrrr-composite-reflectivity",
    "label": "HRRR composite reflectivity",
    "credit": "NOAA/NCEP HRRR REFC; raster prepared by archive operator",
    "kind": "forecast",
    "issuedAt": "2026-03-09T02:00:00Z",
    "validAt": "2026-03-09T05:00:00Z",
    "bbox": [-122, 43, -120, 45],
    "file": "hrrr-0309-02z-f03.png",
    "permissionConfirmed": true,
    "radar": {
      "noData": "transparent",
      "legend": [
        {"minDbz": 0, "color": "#69af43"},
        {"minDbz": 40, "color": "#dc4321"}
      ]
    }
  }
]
```

For the browser-only build, use **Explore → Records → Imagery → Import
imagery** with the same manifest. Use simple filenames for selected files
or confirm the hosts to fetch direct HTTPS links that allow browser reads.
Image bytes and frame metadata are saved locally before preview; the
browser does not transmit the files to the Regardless host.

The browser archive also offers **Save radar** (Iowa Environmental Mesonet’s
NEXRAD composite) and **Save satellite** (NOAA NESDIS GOES GeoColor) for the
selected location and date. These are observed imagery, not forecast models
or operational warning services. See [browser imagery](BROWSER_RUNTIME.md#saved-radar-and-satellite-imagery)
for coverage and timing.
