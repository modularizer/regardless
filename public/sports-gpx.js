// Parse local GPX tracks without loading external resources or retaining arbitrary XML.
export const MAX_GPX_BYTES = 8 * 1024 * 1024;
const MAX_POINTS = 5000;
const MAX_SEGMENTS = 100;
const namespaces = new Set([null, "", "http://www.topografix.com/GPX/1/0", "http://www.topografix.com/GPX/1/1"]);
const radians = Math.PI / 180;
const decimal = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;
function number(text) {
  const clean = text?.trim();
  return clean && decimal.test(clean) && Number.isFinite(Number(clean)) ? Number(clean) : undefined;
}
function children(element, name) {
  return [...element.children].filter((child) => child.localName === name && child.namespaceURI === element.namespaceURI);
}
function scalar(element, name) {
  const item = children(element, name)[0];
  return item && !item.children.length ? item.textContent : undefined;
}
function point(element) {
  const latitude = number(element.getAttribute("lat")),
    longitude = number(element.getAttribute("lon"));
  if (latitude === undefined || longitude === undefined || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error("This GPX contains an invalid latitude or longitude.");
  }
  const elevationM = number(scalar(element, "ele"));
  const raw = scalar(element, "time")?.trim();
  const parsed = raw && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? Date.parse(raw) : NaN;
  const time = Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
  return {
    latitude,
    longitude,
    ...(elevationM !== undefined && elevationM >= -12000 && elevationM <= 12000 ? { elevationM } : {}),
    ...(time ? { time } : {}),
  };
}
function lengthKm(a, b) {
  const lat = (b.latitude - a.latitude) * radians,
    lon = (b.longitude - a.longitude) * radians;
  const x = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(lon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, x))));
}
/** Compute statistics from original points, then bound the saved geometry without joining gaps. */
export function summarizeGpx(segments) {
  if (!segments.length || segments.length > MAX_SEGMENTS) throw new Error("Choose a GPX with 1 to 100 non-empty segments.");
  let distanceKm = 0,
    elevationGainM = 0,
    talliedElevation = false,
    startedAt,
    endedAt,
    pointCount = 0;
  for (const segment of segments) {
    pointCount += segment.length;
    let previous;
    for (const current of segment) {
      if (current.time) {
        if (!startedAt || current.time < startedAt) startedAt = current.time;
        if (!endedAt || current.time > endedAt) endedAt = current.time;
      }
      if (previous) {
        distanceKm += lengthKm(previous, current);
        if (previous.elevationM !== undefined && current.elevationM !== undefined) {
          talliedElevation = true;
          elevationGainM += Math.max(0, current.elevationM - previous.elevationM);
        }
      }
      previous = current;
    }
  }
  if (pointCount > MAX_POINTS) {
    const minimum = segments.reduce((n, segment) => n + Math.min(2, segment.length), 0);
    const available = MAX_POINTS - minimum;
    segments = segments.map((segment) => {
      const count = Math.min(segment.length, 2 + Math.floor((available * Math.max(0, segment.length - 2)) / (pointCount - minimum)));
      if (count === segment.length) return segment;
      return Array.from({ length: count }, (_, index) => segment[Math.round((index * (segment.length - 1)) / (count - 1))]);
    });
  }
  return {
    segments,
    pointCount,
    retainedPointCount: segments.reduce((n, segment) => n + segment.length, 0),
    distanceKm,
    ...(startedAt ? { startedAt, endedAt } : {}),
    ...(talliedElevation ? { elevationGainM } : {}),
  };
}
export function parseGpx(text, Parser = globalThis.DOMParser) {
  if (typeof text !== "string" || !text.trim()) throw new Error("Choose a non-empty GPX file.");
  if (text.length > MAX_GPX_BYTES || new TextEncoder().encode(text).byteLength > MAX_GPX_BYTES)
    throw new Error("Choose a GPX file no larger than 8 MiB.");
  if (/<!\s*(?:doctype|entity)\b/i.test(text)) throw new Error("GPX files with XML declarations for external data aren't supported.");
  if (!Parser) throw new Error("GPX import needs a browser with XML support.");
  const doc = new Parser().parseFromString(text, "application/xml"),
    root = doc.documentElement;
  if (
    doc.doctype ||
    root?.localName !== "gpx" ||
    !namespaces.has(root.namespaceURI) ||
    doc.getElementsByTagNameNS("http://www.mozilla.org/newlayout/xml/parsererror.xml", "parsererror").length
  ) {
    throw new Error("This file is not a valid GPX track or route.");
  }
  let name;
  const segments = [];
  for (const group of root.children) {
    if (group.namespaceURI !== root.namespaceURI || !["trk", "rte"].includes(group.localName)) continue;
    const isTrack = group.localName === "trk";
    for (const part of isTrack ? children(group, "trkseg") : [group]) {
      const points = children(part, isTrack ? "trkpt" : "rtept");
      if (!points.length) continue;
      if (segments.length >= MAX_SEGMENTS) throw new Error("Choose a GPX with at most 100 segments.");
      name ??= scalar(group, "name")?.trim().replace(/\s+/g, " ").slice(0, 120) || undefined;
      segments.push(points.map(point));
    }
  }
  return { ...summarizeGpx(segments), ...(name ? { name } : {}) };
}
