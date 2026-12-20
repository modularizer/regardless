# Classify archived webcam images

Classifications keep the archived capture ID, image SHA-256, capture time, classifier name/version, and separate review and archive times. They are private, attach to the source image, and do not replace station or weather-model records. A webcam capture timestamp is the time Regardless acquired the frame, not necessarily the original camera exposure time.

Complete [the initial database setup](LOCAL_ARCHIVE.md), build, and set `DATABASE_URL` on the local collector only. Use an archived capture ID from the webcam panel. In the commands below, `classify` means `node dist/webcam-classification/cli.js`.

## Local display OCR

On a host with Tesseract and its English data at the standard Linux executable path `/usr/bin/tesseract`:

```sh
classify ocr CAPTURE_ID VERSION
classify list CAPTURE_ID
classify approve TASK_ID
```

The pipeline OCRs a local copy of the stored frame, never uploads it. It accepts separate lines with an explicit label, value and unit, e.g. `Temperature: 32 °F`, `Humidity 81%`, `Pressure: 101.3 kPa` and `Wind speed: 5 mph`. Exact OCR text and the shown value/unit are kept alongside a converted metric value. Rainfall and snow depth require their explicitly shown units. Ambiguous duplicate or unlabeled lines, invalid ranges and unknown units are skipped, not guessed. Unrecognized layouts may require a custom classifier or a reviewed agent. OCR can misread digits; review outputs against the original frame. `--auto` is available for this deterministic command, but use it only after validating a particular instrument display and camera. Nothing runs automatically on install.

## Agent handoff or reviewed executable

```sh
classify prepare CAPTURE_ID agent your-agent v1 ./new-private-task-dir
# Use the task.json and image in that directory with an explicitly authorized agent.
classify submit TASK_ID ./new-private-task-dir/result.json
classify list CAPTURE_ID
classify approve TASK_ID
# Or use reject TASK_ID, or fail TASK_ID for an abandoned, still-pending task.
```

The owner chooses whether an external agent may receive a private camera frame. The app never makes that transfer. A local agent is preferable for private images; do not upload sensitive images without permission. Only the packet file and the linked image are needed, never database credentials. The result is a versioned JSON object with the IDs and exact hash copied from the task:

```json
{
  "schema": 1,
  "taskId": "<taskId from task.json>",
  "captureId": "<captureId from task.json>",
  "sha256": "<sha256 from task.json>",
  "result": { "precipitation":"uncertain", "sky":"overcast" },
  "measurements": [{ "rawText":"Temperature: 32 °F", "confidence":0.91 }],
  "notes": "The overlay is readable; the ground is outside the frame."
}
```

Every result includes at least one qualitative condition or a directly visible instrument reading. Allowed conditions:
- `sky`: clear, partly-cloudy, overcast, not-visible, uncertain
- `visibility`: clear, reduced, poor, not-visible, uncertain
- `precipitation`: none-visible, rain, snow, mixed, hail, uncertain
- `snowCover`: none-visible, patchy, continuous, not-visible, uncertain

Confidence values (optional) range from 0 to 1 and are classifier estimates, not calibrated probabilities. Optional notes should describe visual evidence, not fabricate missing quantities. Quantities like snow depth must be legible measurements in the image; the weather depiction cannot supply them. A camera obscured by darkness, glare, water, or a blocked view is not evidence of clear skies or no rain.

For repeatable deterministic code or a trusted local agent connector:

```sh
classify run CAPTURE_ID deterministic your-vision-rules v1 /absolute/path/to/executable
classify run CAPTURE_ID agent your-agent v1 /absolute/path/to/executable
```

The CLI supplies absolute task and result JSON paths as two arguments, and stores the image next to the task JSON. The trusted executable writes its result to the provided path. The CLI uses a private temporary directory and a bounded, shell-free invocation; this is not an OS sandbox. The app server never executes a classifier or accepts a script. Agent results always require approval; a validated deterministic executable can opt into `--auto`. To schedule it, set up your own owner-controlled job using a trusted classifier and explicitly selected cameras. No scheduler is enabled by default.

## Analyze a webcam link

From **Cameras → Analyze a webcam link**, enter a direct HTTPS JPEG/PNG snapshot URL and verify the camera coordinates, permission and credit. This is not a page scraper, embedded stream, or public share. Each camera has a ten-minute capture slot; a second request in the same slot does not claim another frame. Local Tesseract records only explicit, readable instrument measurements. Queueing agent review prepares a private task; no model is called or sent the image just by clicking it.

On the saved frame, drag a sky rectangle and a natural ground rectangle, or enter the normalized regions by percentage. **Analyze colors** makes a deterministic estimate without an AI service: blue versus neutral cloud-like pixels, pale snow-like versus colored ground, gated for low light and clipped regions. It does not establish direct sunshine, falling snow, or safe trail conditions. White rock, glare, camera autoexposure, shadows, changed camera framing and illuminated nighttime scenes can fool color shortcuts. Use the same camera geometry and avoid buildings, artificial lights, reflections, image overlays and horizon mixing. The local host needs `/usr/bin/ffmpeg` for the bounded static-frame decode.

For an operator-run repeatable check, set `DATABASE_URL` and run `npm run webcam:check -- capture CAMERA.json`. Use the fields `url,cameraId,label,credit,latitude,longitude,permissionConfirmed,mode`; mode can be `capture`, `ocr`, `agent`, or `both`. Add optional `colorRegions` using `{"sky":{"x":0.1,"y":0.05,"width":0.7,"height":0.3},"ground":{"x":0.1,"y":0.55,"width":0.7,"height":0.3}}` (fractions of image width/height). For an existing frame without fetching `npm run webcam:check -- colors REGIONS.json CAPTURE_ID`. No scheduler or external AI link analysis is enabled by default.

## Tune thresholds with past images, then backtest

1. Pick one stable camera, its two regions, and a UTC cutoff **before** tuning. Save daylight, cloudy, snowy, snow-free, and ordinary nuisance examples such as glare or dusk. Do not use this to infer snowfall or snow depth. Leave uncertain ground-truth frames marked `uncertain`.
2. On the archive host run `npm run webcam:backtest -- prepare CAMERA_ID 2026-12-01T00:00:00Z ./private-training-packet`. The new private directory contains **only pre-cutoff frames** and a manifest. No images leave the host automatically.
3. If authorized to share those photos with a selected assistant, give it the **training packet only** and use the prompt below. Review the labels and proposal. Separately label the later frames without telling the tuning assistant those answers.
4. Run `npm run webcam:backtest -- run CONFIG.json`, using this structure:

```json
{
  "cameraId":"ridge-camera",
  "target":"snow",
  "trainBefore":"2026-12-01T00:00:00Z",
  "regions":{
    "sky":{"x":0.1,"y":0.05,"width":0.7,"height":0.3},
    "ground":{"x":0.1,"y":0.55,"width":0.7,"height":0.3}
  },
  "frames":[
    {"captureId":"REPLACE_WITH_TRAINING_FRAME_ID","label":"snow-visible"},
    {"captureId":"REPLACE_WITH_LATER_FRAME_ID","label":"none-visible"}
  ],
  "candidate":{"threshold":0.35,"margin":0.08}
}
```

For `sky`, use `clear` or `cloudy` (including partly cloudy); for `snow`, use `snow-visible` or `none-visible`. Either can use `uncertain`. Supply both classes in both time periods and more than the two illustrative frames above. With no candidate, a bounded grid ranks rules only on training images. Duplicate bytes cannot straddle both sets. Test outputs show label counts, abstentions, confusion, coverage and balanced accuracy. Sparse folds are explicitly flagged. Repeated tuning requires a fresh later holdout. The baseline is a fixed two-class reference, not the full multiclass UI classifier. Nothing installs a proposed rule or changes the default.

### Suggested training-agent prompt

```text
Use only the training manifest and images before TRAIN_BEFORE_UTC. Select stable normalized sky and natural-ground rectangles, avoiding overlay text, horizon, roofs and glare. For the requested target, draft visible labels by capture ID and mark ambiguous frames uncertain. Compare only blue-like pixel fraction (sky) or snow-like pixel fraction (ground). Propose a bounded numeric threshold and abstention margin, or say there is too little evidence. Return data only: {regions,frames:[{captureId,label}],candidate:{threshold,margin}}. Explain likely confounders separately. Do not read the holdout, install a rule, or claim snow depth, snowfall, or sunshine from color.
```
