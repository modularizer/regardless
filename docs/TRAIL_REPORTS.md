# Trail reports

Open **My log → Trail reports**. The Conditions view records running, road or mountain biking, hiking, Nordic or alpine skiing, snowboarding, trail riding, and any sport name you enter. Record the trail, surface, a condition, notes or measurements. Sport-specific shortcuts suggest things like mud depth, standing water, new snow and coverage; custom metrics accept a label, optional unit and number.

**Add GPX** accepts a local run, ride, ski or grooming export. Track and route geometry stays on the archive host, with segment gaps intact. A large track is simplified for the saved map; calculated distance and elevation gain use the original points. The original GPX is not stored. Add where and when you encountered the conditions, and save the report. The GPX time is editable and distinct from the time the archive recorded it.

**Add photo** reads JPEG EXIF or PNG eXIf locally. If the camera stored GPS coordinates and a capture time, they prefill Place & time for you to check. If the photo has no time zone, review the displayed local time before saving. Without metadata, add the relevant place and time yourself. No camera metadata is retained inside the saved image. No photo is sent to an external model, and the app does not infer trail conditions from pixels.

Use **Grooming** to save a point or GPX line with a grooming time. The map colors locations and segments by how recently they were reported groomed; tap one for its exact time. It shows local route geometry and a coordinate grid, without a downloaded basemap. These are your archived reports, not automatic resort feeds, live tracking or a trail safety determination.

Apply migrations `0024` and `0025` after the preceding local archive migrations.

## Grooming feeds

**Trail reports → Grooming → Grooming feeds** links to [Meissner Nordic’s Virginia Meissner report](https://meissnernordic.org/grooming-nordic-pulse/). It publishes through Nordic Pulse, whose [terms](https://www.nordic-pulse.com/terms-conditions) restrict API access to approved clients and do not permit unapproved scraping or collection. Regardless does not sync that provider. If you obtain permission covering archival use, use the provider’s approved interface and convert its licensed output to the format below.

An archive operator can configure up to 12 authorized, direct HTTPS JSON feeds with a private file pointed to by `REGARDLESS_GROOMING_FEEDS_PATH`. Add an entry like:

```json
[
  {"id":"club","label":"Trail club","area":"West loop","publicUrl":"https://club.example.org/grooming",
   "feedUrl":"https://club.example.org/authorized/grooming.json","permissionConfirmed":true}
]
```

The HTTPS endpoint must resolve to public IPv4 and respond directly on port 443. URLs with credentials and redirects are rejected. For a bearer key, add e.g. `"tokenEnv":"REGARDLESS_GROOMING_TOKEN_CLUB"` and set that environment variable on the host. The browser never sees the intake URL or token. Use **Sync now** or run `npm run grooming -- sync club`; no automatic schedule is installed.

Each export is an object like:

```json
{"version":1,"events":[{"id":"run-874-tangent","name":"Tangent Loop",
 "groomedAt":"2026-12-16T15:20:00Z","status":"Track set",
 "segments":[[{"latitude":44.01,"longitude":-121.54},{"latitude":44.012,"longitude":-121.541}]]}]}
```

Use a stable event ID, include the **actual grooming time** with its offset, and provide a WGS84 point or separated route segments. Later edits retain older versions and retrieval receipts; repeated identical snapshots do not create additional map events. Empty feeds don't invent grooming events. Feed entries are labeled separately from personal reports. Apply migration `0026`.

## Crowds and parking

In a trail condition report, tap **Crowds & parking** to rate the trail and lot separately. Either rating may be omitted, or tap a selected chip again to clear it. Ratings are observations at the report's time, not a live parking prediction. If you measured them, **Add metrics** has **Cars parked** and **Parking wait** shortcuts; a zero count or wait is valid.
