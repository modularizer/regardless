/** First step only: route a source to existing owner-controlled setup; never fetch a pasted URL. */
const icons = {
  forecast: "M6 15a4 4 0 1 1 0-8 5 5 0 0 1 9 0 4 4 0 1 1 2 8ZM7 19h10M10 22h4",
  camera: "M2 7h4l2-3h8l2 3h4v14H2z M15.6 13.5a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0z",
  sensors: "M2 14h4l3-8 5 13 3-6h5 M18 4h3m-1.5-1.5v3",
  marine: "M2 9q4-4 8 0t8 0l4-2M2 14q4-4 8 0t8 0l4-2M2 19q4-4 8 0t8 0l4-2",
  trail: "M2 20 9 8l3 5 2-3 8 10z M10 3h1m5 0h4v4",
  journal: "M5 3h13l2 2v16H5z M9 8h6m-6 4h8m-8 4h8M2 7h5m-5 6h5m-5 6h5",
};
const types = [
  {
    id: "forecast",
    name: "Forecast website or feed",
    verb: "Open capture tools",
    tag: "Forecast",
    text: "Set up an approved forecast source and review what it captures.",
    tip: "The capture monitor shows existing sources. A new publisher needs an owner-approved connector or feed configuration.",
    href: "./agent-capture.html",
  },
  {
    id: "camera",
    name: "Webcam",
    verb: "Set up a camera",
    tag: "Images",
    text: "Save a direct JPEG or PNG, then read the sky or an instrument display.",
    tip: "Review the direct image link in the camera tool. A camera webpage or streaming video isn’t an image feed.",
    href: "./webcam-analysis.html",
    coords: true,
  },
  {
    id: "sensors",
    name: "Local sensor",
    verb: "Open sensor setup",
    tag: "Measurements",
    text: "Bring your own sensor, Home Assistant, or a supported thermostat.",
    tip: "Follow local sensor setup. Don’t paste LAN links or access tokens into this public-link box.",
    href: "./sensors.html",
  },
  {
    id: "marine",
    name: "Marine source",
    verb: "Open marine tools",
    tag: "Water",
    text: "Save an offshore forecast or pull observations from a NOAA station.",
    tip: "Choose Offshore model or NOAA station in the marine tool. Enter the station ID for a station reading.",
    href: "./marine.html",
    coords: true,
  },
  {
    id: "trail",
    name: "Trails & grooming",
    verb: "Open sports log",
    tag: "Outdoor reports",
    text: "Log conditions, add a GPX, or import a permitted grooming feed.",
    tip: "Only use grooming exports you’re authorized to collect. A public report page is not permission to scrape or mirror it.",
    href: "./sports.html",
  },
  {
    id: "journal",
    name: "Your own report",
    verb: "Open My log",
    tag: "Personal",
    text: "Record what you saw, a measurement you took, or your own forecast.",
    tip: "Open My log in the explorer to save a private observation or a forecast.",
    href: "./",
  },
];
const get = (id) => document.getElementById(id);
const sourceParams = new URLSearchParams(location.search);
const coords = new URLSearchParams();
for (const [key, limit] of [
  ["latitude", 90],
  ["longitude", 180],
]) {
  const v = sourceParams.get(key);
  if (v !== null && v.trim() && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= limit) coords.set(key, String(Number(v)));
}
const place = (sourceParams.get("name") ?? sourceParams.get("place"))?.trim().slice(0, 100);
if (place) {
  get("source-place").textContent = "Working near " + place;
  get("source-place").hidden = false;
}
function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function icon(id) {
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", icons[id]);
  svg.append(path);
  return svg;
}
function address(type) {
  return type.href + (type.coords && coords.size === 2 ? "?" + coords : "");
}
function setupLink(type, text, className, source) {
  const link = node("a", text, className);
  const carry = source && (type.id === "forecast" || type.id === "camera");
  link.href = address(type) + (carry ? "#" + new URLSearchParams({ sourceUrl: source.href }) : "");
  return link;
}
for (const type of types) {
  const link = setupLink(type, undefined, "source-card");
  link.dataset.tint = type.id;
  const rail = node("div", undefined, "card-rail"),
    mark = node("div", undefined, "source-mark");
  mark.append(icon(type.id));
  rail.append(mark, node("small", type.tag));
  link.append(rail, node("h2", type.name), node("p", type.text), node("span", type.verb + " ↗", "card-verb"));
  get("source-cards").append(link);
}
const dialog = get("source-link-dialog"),
  input = get("source-link-value"),
  status = get("source-link-status"),
  results = get("source-link-results");
function publicLink(raw) {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    // This box only suggests a local tool, but avoid accepting local endpoints or credentials.
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      !h.includes(".") ||
      /^\d+(\.\d+)+$/.test(h) ||
      /(?:^|\.)(?:localhost|local|lan|internal|home|test|invalid)\.?$/.test(h) ||
      h.startsWith("[")
    )
      throw new Error();
    return u;
  } catch {
    throw new Error("Enter a public HTTPS link without a username, password, or custom port.");
  }
}
function likely(u) {
  const hostname = u.hostname.toLowerCase(),
    path = u.pathname.toLowerCase();
  if (/\.(?:jpe?g|png)$/.test(path)) return "camera";
  if (/(?:^|\.)tidesandcurrents\.noaa\.gov$/.test(hostname) || hostname === "marine-api.open-meteo.com") return "marine";
  if (hostname === "nordic-pulse.com" || hostname.endsWith(".nordic-pulse.com") || /\.(?:gpx|fit)$/.test(path)) return "trail";
  if (/(?:^|\.)weather\.gov$/.test(hostname) || hostname === "api.open-meteo.com") return "forecast";
  return null;
}
function review() {
  results.replaceChildren();
  let url;
  try {
    url = publicLink(input.value.trim());
  } catch (error) {
    input.setAttribute("aria-invalid", "true");
    status.textContent = error.message;
    input.focus();
    return;
  }
  input.removeAttribute("aria-invalid");
  const hint = likely(url);
  status.textContent = hint
    ? "Likely match for " + url.hostname + ". Confirm the setup below."
    : "Choose what you want to collect from " + url.hostname + ".";
  const relevant = types.filter((type) => ["forecast", "camera", "marine", "trail"].includes(type.id));
  for (const type of [...relevant].sort((a, b) => Number(b.id === hint) - Number(a.id === hint))) {
    const choice = node("div", undefined, "link-choice");
    choice.append(setupLink(type, type.name + (type.id === hint ? " · Suggested" : ""), "", url), node("p", type.tip));
    results.append(choice);
  }
}
get("source-link-open").addEventListener("click", () => {
  dialog.showModal();
  input.focus();
});
get("source-link-close").addEventListener("click", () => dialog.close());
get("source-link-review").addEventListener("click", review);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    review();
  }
});
input.addEventListener("input", () => {
  input.removeAttribute("aria-invalid");
  results.replaceChildren();
  status.textContent = "Find where to set up this link. Nothing is fetched here.";
});
