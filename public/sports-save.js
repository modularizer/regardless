/** Attach a GPX track or photo, then validate and save a report. */
import { mapPoint, renderEditor, timeValue, useInstant } from "./sports-editor.js";
import { MAX_GPX_BYTES, parseGpx } from "./sports-gpx.js";
import { readPhotoMetadata } from "./sports-photo.js";
import { loadReports, openReport, request } from "./sports-reports.js";
import { editor, el, get, msg, setPressed, state } from "./sports-state.js";

export async function selectGpx(input) {
  const file = input.files?.[0];
  if (!file) return;
  const version = state.draftVersion;
  msg.textContent = "";
  state.fileBusy++;
  try {
    if (file.size > MAX_GPX_BYTES) throw new Error("Choose a GPX up to 8 MiB.");
    const parsed = parseGpx(await file.text());
    if (version !== state.draftVersion || !editor.open) return;
    state.track = parsed;
    if (!get("sports-name").value.trim() && parsed.name) get("sports-name").value = parsed.name.slice(0, 120);
    if (parsed.endedAt || parsed.startedAt)
      useInstant(parsed.endedAt ?? parsed.startedAt, "From your GPX. Change the time if the report describes another moment.");
    renderEditor();
    msg.textContent = "GPX attached. Add what you noticed on the trail.";
  } catch (error) {
    input.value = "";
    msg.textContent = error.message;
  } finally {
    state.fileBusy--;
  }
}

async function resizedPhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 32_000_000) throw new Error("Choose a photo smaller than 32 megapixels.");
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = el("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Couldn’t prepare the photo locally.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn’t prepare the photo."))), "image/jpeg", 0.84),
    );
  } finally {
    bitmap.close();
  }
}

export async function selectPhoto(input) {
  const file = input.files?.[0];
  if (!file) return;
  const version = ++state.photoToken;
  state.fileBusy++;
  msg.textContent = "Reading photo locally…";
  try {
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 12 * 1024 * 1024)
      throw new Error("Choose a JPEG or PNG up to 12 MiB.");
    const metadata = readPhotoMetadata(await file.arrayBuffer()),
      blob = await resizedPhoto(file);
    if (version !== state.photoToken || !editor.open) return;
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photo = { metadata, blob };
    state.photoUrl = URL.createObjectURL(blob);
    if (Number.isFinite(metadata.latitude) && Number.isFinite(metadata.longitude)) mapPoint(metadata);
    if (metadata.capturedAt) useInstant(metadata.capturedAt, "Exact capture time from photo metadata (shown in your device time zone).");
    else if (metadata.localTime) {
      get("sports-datetime").value = metadata.localTime;
      state.timeBasis = undefined;
      get("sports-time-source").textContent = "Photo has no time zone. Check this time against your device time zone before saving.";
    }
    renderEditor();
    msg.textContent =
      metadata.capturedAt || metadata.localTime || Number.isFinite(metadata.latitude)
        ? "Check detected details under Place & time."
        : "No embedded time or location was found. Enter either under Place & time.";
  } catch (error) {
    if (version === state.photoToken) {
      input.value = "";
      msg.textContent = error.message;
    }
  } finally {
    state.fileBusy--;
  }
}

function reportInput() {
  const name = get("sports-name").value.trim(),
    notes = get("sports-notes").value.trim();
  if (!name || !state.sport) throw new Error("Enter a trail name and choose a sport.");
  const lat = get("sports-lat"),
    lon = get("sports-lon");
  const hasPoint = lat.value !== "" || lon.value !== "";
  if (
    hasPoint &&
    (!lat.validity.valid || !lon.validity.valid || !Number.isFinite(lat.valueAsNumber) || !Number.isFinite(lon.valueAsNumber))
  )
    throw new Error("Enter both valid latitude and longitude under Place & time.");
  const numeric = state.metrics
    .filter((m) => m.value !== "" || m.name !== "" || m.unit !== "")
    .map((m) => {
      if (!m.name.trim() || m.value === "" || !Number.isFinite(Number(m.value)))
        throw new Error("Fill in the name and value for each metric, or remove the empty row.");
      return { name: m.name.trim(), unit: m.unit.trim(), value: Number(m.value) };
    });
  if (state.track) {
    const automatic = [{ name: "GPX distance", unit: "km", value: Math.round(state.track.distanceKm * 1000) / 1000 }];
    if (Number.isFinite(state.track.elevationGainM))
      automatic.push({ name: "GPX elevation gain", unit: "m", value: Math.round(state.track.elevationGainM) });
    const duration = (Date.parse(state.track.endedAt) - Date.parse(state.track.startedAt)) / 1000;
    if (duration > 0) automatic.push({ name: "GPX elapsed time", unit: "s", value: duration });
    for (const item of automatic) if (!numeric.some((m) => m.name === item.name && m.unit === item.unit)) numeric.push(item);
  }
  return {
    kind: state.kind,
    sport: state.sport,
    name,
    occurredAt: timeValue(),
    ...(hasPoint ? { point: { latitude: lat.valueAsNumber, longitude: lon.valueAsNumber } } : {}),
    ...(notes
      ? { notes }
      : state.photo && !state.surface && !state.trailStatus && !numeric.length && !state.track && state.kind === "condition"
        ? { notes: "Photo report." }
        : {}),
    ...(state.kind === "condition" && Object.keys(state.crowds).length ? { crowds: state.crowds } : {}),
    ...(state.surface ? { surface: state.surface } : {}),
    ...(state.trailStatus ? { status: state.trailStatus } : {}),
    ...(numeric.length ? { metrics: numeric } : {}),
    ...(state.track ? { segments: state.track.segments } : {}),
  };
}

export async function save() {
  if (state.saving) return;
  if (state.fileBusy) {
    msg.textContent = "Finish preparing the attachment before saving.";
    return;
  }
  const control = get("sports-save");
  try {
    state.saving = true;
    control.disabled = true;
    msg.textContent = state.committed ? "Saving photo…" : "Saving report…";
    if (!state.committed) {
      const input = reportInput(),
        key = JSON.stringify(input);
      if (state.retry?.key !== key) state.retry = { key, id: crypto.randomUUID() };
      state.committed = await request("./saveSportsReport", {
        method: "POST",
        headers: { "Content-Type": "application/vnd.regardless.sports+json", "X-Regardless-Local": "1" },
        body: JSON.stringify({ id: state.retry.id, ...input }),
      });
    }
    if (state.photo)
      await request("./uploadSportsPhoto?id=" + encodeURIComponent(state.committed.id), {
        method: "POST",
        headers: { "Content-Type": state.photo.blob.type, "X-Regardless-Local": "1" },
        body: state.photo.blob,
      });
    state.reportView = state.committed.kind;
    state.period = 0;
    get("sports-period").textContent = "All dates";
    setPressed("[data-view]", state.reportView, "view");
    editor.close();
    await loadReports();
    await openReport(state.committed.id);
  } catch (error) {
    msg.textContent = state.committed ? "Report saved; photo not confirmed. Try saving again. " + error.message : error.message;
    if (state.committed) {
      get("sports-edit-main").inert = true;
      control.textContent = "Retry photo";
    }
  } finally {
    state.saving = false;
    control.disabled = false;
  }
}
