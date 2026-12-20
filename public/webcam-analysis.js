import { createFrameView } from "./webcam-frame.js";
const get = (id) => document.getElementById(id);
const field = (id) => get(id).value.trim();
const details = get("camera-details"),
  coordinateDialog = get("camera-coordinates");
const feedback = get("camera-feedback"),
  label = get("camera-details-open"),
  svg = get("camera-regions");
const browserOnly = document.documentElement.dataset.runtime === "browser";
const cameraView = createFrameView();
const fileInput = get("camera-file");
get("camera-file-option").hidden = !browserOnly;
get("camera-agent").hidden = browserOnly;
if (browserOnly) {
  get("camera-ocr").setAttribute("aria-pressed", "false");
  get("camera-ocr").title = "Optional local OCR; its English model is loaded the first time.";
}
const params = new URLSearchParams(location.search);
for (const [key, id] of [
  ["latitude", "camera-lat"],
  ["longitude", "camera-lon"],
]) {
  const value = params.get(key);
  if (value !== null && Number.isFinite(Number(value))) get(id).value = value;
}
const sourceLink = new URLSearchParams(location.hash.slice(1)).get("sourceUrl");
if (sourceLink) {
  try {
    const source = new URL(sourceLink);
    if (source.protocol === "https:" && !source.username && !source.password) get("camera-url").value = source.href;
  } catch {
    // Ignore a malformed link and leave the field empty.
  }
  history.replaceState(null, "", location.pathname + location.search);
}
let captureId,
  regions = {},
  drag,
  activeRegion = "sky";
const shortName = () => field("camera-name");
function refreshName() {
  label.textContent = shortName() || "Camera details";
}
refreshName();
get("camera-details-open").addEventListener("click", () => details.showModal());
get("camera-details-done").addEventListener("click", () => {
  refreshName();
  details.close();
});
for (const id of ["camera-ocr", "camera-agent"]) {
  const item = get(id);
  item.addEventListener("click", () => item.setAttribute("aria-pressed", String(item.getAttribute("aria-pressed") !== "true")));
}
const selected = (id) => get(id).getAttribute("aria-pressed") === "true";
async function post(path, data) {
  const resp = await fetch("./" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" },
    body: JSON.stringify(data),
  });
  const reply = await resp.json().catch(() => ({ error: "The local archive did not return a usable result." }));
  if (!resp.ok) throw new Error(reply.error ?? "Couldn’t complete the analysis.");
  return reply;
}
function cameraId(url) {
  const hostname = url ? new URL(url).hostname : "imported-still";
  const slug =
    shortName()
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "camera";
  let hash = 0x811c9dc5;
  for (const code of hostname) hash = Math.imul(hash ^ code.charCodeAt(0), 16777619);
  return slug + "-" + (hash >>> 0).toString(16);
}
function messages(list, lines) {
  list.replaceChildren(
    ...lines.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }),
  );
}
async function runCapture() {
  const control = get("camera-capture"),
    url = field("camera-url"),
    name = shortName(),
    credit = field("camera-credit");
  const file = browserOnly ? fileInput.files?.[0] : undefined;
  const latitude = get("camera-lat").valueAsNumber,
    longitude = get("camera-lon").valueAsNumber;
  if (
    !name ||
    !credit ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    feedback.textContent = "Enter the camera name, credit, and coordinates.";
    details.showModal();
    return;
  }
  if (!get("camera-permission").checked) {
    feedback.textContent = "Confirm permission before capturing the webcam.";
    return;
  }
  let id;
  try {
    id = cameraId(file ? "" : url);
  } catch {
    feedback.textContent = "Enter a direct HTTPS image link.";
    return;
  }
  const ocr = selected("camera-ocr"),
    agent = selected("camera-agent");
  control.disabled = true;
  feedback.textContent = "Fetching the still image and saving it to the local archive…";
  try {
    const data = { cameraId: id, label: name, credit, latitude, longitude, permissionConfirmed: true,
      mode: agent ? (ocr ? "both" : "agent") : ocr ? "ocr" : "capture" };
    let result;
    if (file) {
      const response = await fetch("./importBrowserWebcam?" + new URLSearchParams(data), {
        method: "POST", headers: { "Content-Type": file.type, "X-Regardless-Local": "1" }, body: file,
      });
      result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Couldn’t import the still.");
    } else result = await post("analyzeWebcamLink", { ...data, url });
    captureId = result.captureId;
    regions = {};
    drag = undefined;
    updateRegions();
    setRegion("sky");
    get("camera-output").hidden = false;
    await cameraView.show(get("camera-image"), captureId);
    get("camera-time").dateTime = result.acquiredAt;
    get("camera-time").textContent = new Date(result.acquiredAt).toLocaleString();
    get("camera-color-feedback").textContent = "";
    const lines = [];
    if (result.ocr.status === "recorded") for (const reading of result.ocr.recording?.measurements ?? []) lines.push(reading.rawText);
    if (result.ocr.status === "no-readings") lines.push("No unambiguous labeled instrument readings found.");
    if (result.ocr.status === "unavailable" || result.ocr.status === "failed")
      lines.push(browserOnly ? "Frame saved, but local OCR could not run. Try once while online to load the browser model." : "Frame saved, but local OCR could not run. Check Tesseract on the archive host.");
    if (result.agent.status === "pending") lines.push("Agent review queued locally. Task " + result.agent.taskId + ". No image was sent.");
    if (result.agent.status === "failed") lines.push("Frame saved, but an agent review task could not be queued.");
    messages(get("camera-results"), lines);
    if (file) fileInput.value = "";
    feedback.textContent = "Frame saved.";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    control.disabled = false;
  }
}
function setRegion(name) {
  activeRegion = name;
  for (const el of document.querySelectorAll("[data-camera-region]"))
    el.setAttribute("aria-pressed", String(el.dataset.cameraRegion === name));
}
function updateRegions() {
  svg.replaceChildren();
  for (const key of ["sky", "ground"]) {
    const r = regions[key];
    if (!r) continue;
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const k of ["x", "y", "width", "height"]) rect.setAttribute(k, String(r[k] * 1000));
    rect.setAttribute("class", "cam-rect-" + key);
    svg.append(rect);
  }
  get("camera-colors-run").disabled = !captureId || !regions.sky || !regions.ground;
}
function mousePoint(event) {
  const bounds = svg.getBoundingClientRect(),
    clamp = (value) => Math.max(0, Math.min(1, value));
  return [clamp((event.clientX - bounds.left) / bounds.width), clamp((event.clientY - bounds.top) / bounds.height)];
}
svg.addEventListener("pointerdown", (event) => {
  if (!captureId || event.button !== 0) return;
  drag = { start: mousePoint(event), key: activeRegion, old: regions[activeRegion], pointerId: event.pointerId };
  svg.setPointerCapture(event.pointerId);
});
svg.addEventListener("pointermove", (event) => {
  if (drag?.pointerId !== event.pointerId) return;
  const [a, b] = drag.start,
    [x, y] = mousePoint(event);
  regions[drag.key] = { x: Math.min(a, x), y: Math.min(b, y), width: Math.abs(a - x), height: Math.abs(b - y) };
  updateRegions();
});
svg.addEventListener("pointerup", (event) => {
  if (drag?.pointerId !== event.pointerId) return;
  const r = regions[drag.key];
  if (!r || r.width < 0.025 || r.height < 0.025) {
    regions[drag.key] = drag.old;
    get("camera-color-feedback").textContent = "Draw a larger region.";
  } else {
    get("camera-color-feedback").textContent = "";
    if (drag.key === "sky" && !regions.ground) setRegion("ground");
  }
  drag = undefined;
  updateRegions();
});
svg.addEventListener("pointercancel", (event) => {
  if (drag?.pointerId === event.pointerId) {
    regions[drag.key] = drag.old;
    drag = undefined;
    updateRegions();
  }
});
for (const el of document.querySelectorAll("[data-camera-region]")) el.addEventListener("click", () => setRegion(el.dataset.cameraRegion));
const coordFields = get("camera-coordinate-fields");
const coordinateKeys = ["x", "y", "width", "height"];
function coordinates() {
  coordFields.replaceChildren();
  for (const name of ["sky", "ground"]) {
    const group = document.createElement("fieldset"),
      legend = document.createElement("legend"),
      row = document.createElement("div");
    legend.textContent = name === "sky" ? "Sky" : "Ground";
    row.className = "cam-quad";
    group.append(legend, row);
    for (const key of coordinateKeys) {
      const wrap = document.createElement("div"),
        label = document.createElement("label"),
        input = document.createElement("input");
      input.id = "camera-" + name + "-" + key;
      label.htmlFor = input.id;
      label.textContent = { x: "Left", y: "Top", width: "Width", height: "Height" }[key];
      input.type = "number";
      input.min = "0";
      input.max = "100";
      input.step = "any";
      if (regions[name]) input.value = String(Math.round(regions[name][key] * 10000) / 100);
      wrap.append(label, input);
      row.append(wrap);
    }
    coordFields.append(group);
  }
  get("camera-coordinate-feedback").textContent = "";
  coordinateDialog.showModal();
}
get("camera-coordinates-open").addEventListener("click", coordinates);
get("camera-coordinates-done").addEventListener("click", () => {
  const next = {};
  for (const name of ["sky", "ground"]) {
    const r = Object.fromEntries(coordinateKeys.map((k) => [k, get("camera-" + name + "-" + k).valueAsNumber / 100]));
    if (Object.values(r).every(Number.isNaN)) continue;
    if (
      !Object.values(r).every(Number.isFinite) ||
      r.x < 0 ||
      r.y < 0 ||
      r.width < 0.025 ||
      r.height < 0.025 ||
      r.x + r.width > 1.000000001 ||
      r.y + r.height > 1.000000001
    ) {
      get("camera-coordinate-feedback").textContent = "Complete each region inside the frame. Minimum width and height: 2.5%.";
      return;
    }
    next[name] = r;
  }
  regions = next;
  updateRegions();
  coordinateDialog.close();
});
const display = {
  clear: "Clear-looking sky",
  "partly-cloudy": "Partly cloudy-looking sky",
  overcast: "Overcast-looking sky",
  uncertain: "Uncertain",
  "none-visible": "No visible snow-like cover",
  patchy: "Possible patchy snow cover",
  continuous: "Possible continuous snow cover",
};
get("camera-colors-run").addEventListener("click", async () => {
  const run = get("camera-colors-run"),
    note = get("camera-color-feedback");
  const id = captureId;
  run.disabled = true;
  note.textContent = "Checking selected pixels locally…";
  try {
    const { recording } = await post("analyzeWebcamColors", { captureId: id, regions });
    if (captureId !== id) return;
    note.textContent = "Sky: " + display[recording.result.sky] + ". Ground: " + display[recording.result.snowCover] + ".";
  } catch (error) {
    if (captureId === id) note.textContent = error.message;
  } finally {
    updateRegions();
  }
});
get("camera-capture").addEventListener("click", () => void runCapture());
get("camera-copy").addEventListener("click", async () => {
  if (!captureId) return;
  try {
    await navigator.clipboard.writeText(captureId);
    feedback.textContent = "Frame ID copied.";
  } catch {
    feedback.textContent = "Frame ID: " + captureId;
  }
});
