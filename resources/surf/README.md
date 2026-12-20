# U.S. coastal beach locator

The compact TSV files are a derivative of EPA’s [legacy BEACH Program GIS extract](https://www.epa.gov/waterdata/waters-geospatial-data-downloads), file [beach_20240228_gpkg.zip](https://dmap-data-commons-ow.s3.amazonaws.com/data/beach/geospatial/beach_20240228_gpkg.zip) (EPA download page lists April 28, 2024). They retain the jurisdiction, EPA beach identifier, name, and published start/end latitude and longitude. No ownership contacts, live warnings, or closure records are included.

The generator filters public, non-dormant, non-historical entries. It excludes Great Lakes states and those parts of New York that do not reach the Atlantic. For the contiguous U.S. it requires a coastal reach; Alaska, Hawaii, and the U.S. island jurisdictions use the coastal recreation waters in EPA’s list. This is an index of listed coastal beaches, not an exhaustive index of every surf break, and it can include protected saltwater. The app estimates the straight-line distance to the listed endpoints or the segment between them; it is not driving distance or a guarantee of public access today. See [EPA BEACON](https://beacon.epa.gov/ords/beacon2/r/beacon_apex/beacon2/map-page) for current agency information.

Regenerate after unpacking a trusted EPA GeoPackage:

```sh
python scripts/build-surf-beach-catalog.py /path/to/beach.gpkg resources/surf
```
