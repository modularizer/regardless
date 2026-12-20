# Record weather webcam snapshots
Regardless can archive images from cameras you own or are authorized to record. No webcam is enabled by default. This feature never asks for the browser's camera and does not embed remote feeds. The app saves the validated JPEG or PNG bytes directly in PostgreSQL, alongside the acquisition timestamp, camera label and attribution. Acquisition time says when Regardless saved the bytes, not when the camera exposed the frame.

## Configure sources
With the local archive enabled, complete [the initial database setup](../db/migrations/README.md). Save a private JSON file with up to eight cameras:

```json
[
  {
    "id": "ridge",
    "label": "Ridge weather camera",
    "credit": "Your camera or licensed provider",
    "latitude": 40.7128,
    "longitude": -74.0060,
    "permissionConfirmed": true,
    "url": "https://camera.example.org/current.jpg"
  },
  {
    "id": "roof",
    "label": "Rooftop sky camera",
    "credit": "Your camera",
    "latitude": 44.04,
    "longitude": -121.31,
    "permissionConfirmed": true,
    "file": "latest-roof.png"
  }
]
```

- **URL:** a direct HTTPS snapshot endpoint on port 443, not a web page, embedded player, MJPEG stream, or authenticated video feed. Redirects, private network targets, and non-public addresses are rejected. The remote collector currently requires public IPv4.
- **File:** relative to the camera list (or an absolute path). This works with an owned local or authenticated camera: let its normal software export a still to that path. Replace the file atomically rather than writing in place. Use weather-facing cameras; don't archive private indoor scenes or people without permission.
- Both routes accept static JPEG/PNG up to 3 MiB and 8.4 megapixels. The operator, not the browser, controls intake.

Build, set `DATABASE_URL`, then run `npm run webcam:collect -- /path/to/cameras.json`. Schedule that same command at your preferred cadence using the host's job scheduler. Respect provider terms and rate limits; the command skips cameras already collected in the same ten-minute UTC window. There is no auto-scheduled collection or deletion. At 250 KiB per unique shot, one camera taking a different shot every 15 minutes uses about 700 MiB per 30 days before database overhead. Identical encoded images are stored once; each new capture window retains its own receipt.

With `ENABLE_LOCAL_ARCHIVE=1`, choose a city and date, then open **Weather webcams** to select a camera and saved time. Only results within 50 km appear. The browser loads saved image bytes from the local app, not the source camera. Keep the archive private. Removing a camera from the list stops new captures without deleting historical images.

Verification: with temporary native PostgreSQL, the collector recorded a controlled PNG, skipped a second attempt in the same time window, and the app returned byte-identical image data. Chromium displayed the saved frame and the empty state on a different date. No third-party camera was enabled or scheduled during verification.

## Interpret saved images

Use the optional [webcam classification pipeline](WEBCAM_CLASSIFICATION.md) after saving a frame. A reviewed agent or a trusted local program can record visible weather conditions. The local OCR command can extract explicit, labelled instrument text; these readings preserve the visible text and remain distinct from scene estimates.
