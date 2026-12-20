# Personal weather

Open **My weather log** below the forecast explorer. Use **Log observation** for what you measured or saw, or **Add my forecast** to record what you expect. Either can contain measurements, notes, or both. Observations can also record what you were doing, what you wore and whether you felt cold, just right, or warm; with separate fields for layers you left on, took off, and added. This is personal comfort, not the weather report’s “feels like” number. Both are private to the enabled local archive, separate from official forecasts and station readings. Personal entries appear on their target or observed date, not the day they were typed in. The log’s own date picker can look further ahead than the main explorer.

The outfit editor lets you turn a 3D mannequin and mark garments worn, kept on, taken off, or added. Text fields still work without 3D and accept any item of clothing.

The time field is local to the selected place. The archive stores its UTC instant and the server's actual recording time separately. Forecasts must be for now or the future; observations must be for now or the past. On a daylight-saving clock change, nonexistent and repeated local times are rejected rather than guessed. Measurements use the displayed units. Missing values stay blank, and observed rainfall totals can include their measurement period in notes.

Complete [the initial database setup](LOCAL_ARCHIVE.md) before saving personal weather. Reading and writing require the loopback host and the local archive flag. This isn't a shared journal or an account system. Personal forecasts and observations are shown side by side in their own panel, not included in official model-accuracy calculations.

## Wardrobe

Open **Wardrobe** from My weather log. Name an item whatever you call it, and optionally note the material, warmth, and anything useful about it. Map it to a generic 3D shape if one fits, or leave it unmapped. Mapping affects the preview, not the recorded garment's identity. When logging an observation, use generic clothing, a named item, or both. Each named entry records its own worn/kept/removed/added action. Renaming or removing an item later doesn't change the name or attributes previously recorded in your log. Complete [the initial database setup](LOCAL_ARCHIVE.md) before using this version with a local archive.

A color swatch can tint the mapped 3D garment without changing its shape. An unmapped item still keeps its name, details and color swatch, but no model is drawn for it. Personal warmth is a label, not an insulation rating or a substitute for a previously logged comfort outcome.

### Build a garment

Start from a known 3D template, adjust it with swatches and pattern controls, or describe it in ordinary text. “Purple shirt with a yellow stripe” becomes the shirt template with editable colors and a stripe. Sleeves on shirts, patterns, and colors are evaluated by the local renderer. Use `GET /garmentTemplates` to list actual shapes and starting recipes, and `POST /checkGarmentRecipe` with the usual same-origin header to validate a recipe without saving it. This tool does not execute mesh code.

A JPEG/PNG can be attached privately to an item. It is served only from the loopback archive. **Build from photo** is a separate, affirmative action that prepares an editable recipe, not a full photogrammetry reconstruction. The browser reduces its size and the server strips image metadata before that request. Unmapped shapes can keep their photos without being misrepresented by a known template. No photo leaves the app from a normal photo save.

Filter planning uses the no-model parser first, then optional [GPT‑6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna). Photo drafting uses [GPT‑6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) only after the explicit photo request and consent, with a separate bounded request budget. Set `REGARDLESS_SEARCH_OPENAI_KEY` on the server to enable either optional model. No credentials, archive records, or other images accompany a photo draft.

### Hair details

In **My log → Log observation**, tap **Add hair details** within the outfit editor. Tap a preset or type your own description for hair length, facial hair, or both. Leave either field blank if you don't want to record it; choosing **None** explicitly records no facial hair. Hair details are optional and saved with the dated observation, not inferred from a photo or used as a live wardrobe profile. They can be recorded on their own. Complete [the initial database setup](LOCAL_ARCHIVE.md) before logging hair details.

### Ocean and lake ice

Tap **Ocean** from an observation or personal forecast. Record water temperature, visibility as a distance, wave height and period, tide height with a reference datum (e.g. MLLW), clarity, surf, wind relative to the beach, and chop. Missing readings stay blank. Surface chop, clarity labels and surf are personal reports or estimates, not automatic measurements.

Tap **Lake ice** from a past or current observation. Record area-wide coverage and separately entered thinnest, thickest or average thickness. Add up to 20 spot measurements, each with a name, coordinates, or both. Spot samples do not automatically become a lake-wide average. None of these values tells you whether ice is safe. Metric or US units follow the explorer setting. Complete [the initial database setup](LOCAL_ARCHIVE.md).

### Custom numeric metrics

In either kind of entry, open **Custom metrics → New metric**. Give it a name and optional unit, then pick that same metric on subsequent entries. Zero counts as a reading. Each saved record keeps the label and unit it had at the time. Complete [the initial database setup](LOCAL_ARCHIVE.md).

For a local instrument or collector you already control, use `npm run metrics:record -- ENTRY.json` on the archive host with `DATABASE_URL` set. It calls the same validation and idempotent write as the website. An entry uses `id` (a client-generated UUID v4, stable across retries), `kind` (`observation` or `forecast`), `latitude`, `longitude`, `timezone`, `localTime` (`YYYY-MM-DDTHH:mm` in the selected timezone), `notes` (empty or identify the instrument/source), `measurements` (may be `{}`), and `customMetrics` containing `{id,value}` pairs. Obtain the catalog IDs from the local `GET /customMetrics` endpoint. No sensors are auto-discovered or polled.
