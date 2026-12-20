import { createFrameView } from "./webcam-frame.js";
const frameView = createFrameView();
/** Private webcam history: load metadata on demand and fetch only the selected image. */
let active, classificationRequest;
const el = (id) => document.getElementById(id);
const pane = () => el("webcam-pane");

export function bindWebcams(selection) {
  const details = pane();
  details.hidden = false;
  details.addEventListener("toggle", () => {
    if (details.open) loadWebcams(selection());
    else {
      active?.abort();
      classificationRequest?.abort();
    }
  });
}
export async function loadWebcams({ latitude, longitude, timezone, date }) {
  const details = pane();
  if (details.hidden || !details.open || !date) return;
  active?.abort();
  classificationRequest?.abort();
  el("webcam-classification").hidden = true;
  const request = new AbortController();
  active = request;
  const notice = el("webcam-status"),
    fields = el("webcam-fields"),
    image = el("webcam-image");
  notice.textContent = "Loading webcam history…";
  fields.hidden = true;
  frameView.clear();
  image.removeAttribute("src");
  try {
    const response = await fetch("./getWebcamDay?" + new URLSearchParams({ latitude, longitude, timezone, date }), {
      signal: request.signal,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Couldn’t load webcam history.");
    const frames = await response.json();
    if (active !== request) return;
    if (!frames.length) {
      notice.textContent = "No saved webcam images within 50 km on this date.";
      return;
    }
    const cameras = new Map();
    for (const frame of frames) {
      const entries = cameras.get(frame.camera) ?? [];
      entries.push(frame);
      cameras.set(frame.camera, entries);
    }
    const camera = el("webcam-camera"),
      time = el("webcam-time"),
      credit = el("webcam-credit");
    const format = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    camera.replaceChildren(...[...cameras].map(([id, list]) => new Option(list[0].label, id)));
    function show() {
      const frame = cameras.get(camera.value)?.find((x) => x.id === time.value);
      if (!frame) return;
      notice.textContent = "";
      image.alt = frame.label + " weather webcam image";
      void frameView.show(image, frame.id).catch(() => { if (time.value === frame.id) notice.textContent = "Couldn’t load this saved image."; });
      credit.textContent = "Image source: " + frame.credit;
      for (const control of [camera, time]) {
        const button = el("webcam-fields").querySelector('[data-control="' + control.id + '"]');
        button.textContent = (control.selectedOptions[0]?.text ?? "Choose") + " ⌄";
      }
      const copy = el("webcam-copy-id");
      copy.textContent = "Copy frame ID";
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(frame.id);
          copy.textContent = "Copied";
        } catch {
          notice.textContent = "Frame ID: " + frame.id;
        }
      };
      void showClassification(frame.id);
    }
    function select() {
      time.replaceChildren(...(cameras.get(camera.value) ?? []).map((f) => new Option(format.format(new Date(f.acquiredAt)), f.id)));
      show();
    }
    camera.onchange = select;
    time.onchange = show;
    image.onerror = () => {
      if (image.hasAttribute("src")) notice.textContent = "Couldn’t load this saved image.";
    };
    fields.hidden = false;
    select();
  } catch (error) {
    if (!request.signal.aborted) notice.textContent = error.message || "Couldn’t load webcam history.";
  }
}

const conditionNames = { sky: "Sky", visibility: "Visibility", precipitation: "Precipitation", snowCover: "Snow cover" };
const readingNames = {
  temperature: "Temperature",
  humidity: "Humidity",
  pressure: "Pressure",
  windSpeed: "Wind speed",
  precipitation: "Precipitation",
  snowDepth: "Snow depth",
};
const displayNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
function item(tag, text, mode) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (mode) node.className = mode;
  return node;
}
async function showClassification(id) {
  classificationRequest?.abort();
  const request = new AbortController();
  classificationRequest = request;
  const container = el("webcam-classification");
  container.replaceChildren();
  container.hidden = true;
  try {
    const response = await fetch("./webcamClassifications?" + new URLSearchParams({ id }), { cache: "no-store", signal: request.signal });
    if (!response.ok) throw new Error("Classification history unavailable.");
    const body = await response.json();
    if (classificationRequest !== request || request.signal.aborted) return;
    if (!Array.isArray(body.classifications) || !body.classifications.length) return;
    const heading = item("h3", "From this image");
    container.append(heading);
    for (const entry of body.classifications) {
      const card = document.createElement("article");
      card.append(item("p", entry.method === "agent" ? "Agent interpretation · reviewed" : "Code classification", "muted"));
      const conditions = Object.entries(entry.result ?? {}).map(
        ([key, value]) => (conditionNames[key] ?? key) + ": " + String(value).replaceAll("-", " "),
      );
      if (conditions.length) card.append(item("p", conditions.join(" · ")));
      if (Array.isArray(entry.measurements) && entry.measurements.length) {
        const readings = document.createElement("ul");
        for (const value of entry.measurements) {
          if (!Number.isFinite(value.value)) continue;
          const row = item("li", (readingNames[value.metric] ?? "Reading") + ": " + displayNumber.format(value.value) + " " + value.unit);
          row.append(item("small", "Visible text: " + value.rawText, "muted"));
          readings.append(row);
        }
        if (readings.children.length) card.append(item("strong", "Instrument text in the photo"), readings);
      }
      if (entry.notes) card.append(item("p", entry.notes, "muted"));
      card.append(item("small", entry.classifier + " · " + entry.version, "muted"));
      container.append(card);
    }
    container.hidden = false;
  } catch (error) {
    if (classificationRequest !== request || request.signal.aborted) return;
    container.replaceChildren(item("p", error instanceof Error ? error.message : "Classification history unavailable.", "muted"));
    container.hidden = false;
  }
}
