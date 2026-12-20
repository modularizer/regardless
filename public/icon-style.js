/** Bounded, shareable visual parameters for the vector weather renderer. */
export const iconPalettes = {
  natural: {
    label: "Natural",
    sun: "#f6bb43",
    cloud: "#dfeaf0",
    water: "#267ba2",
    ink: "#416270",
    wind: "#42736b",
    hazard: "#a5362a",
    ground: "#f3eadb",
  },
  coast: {
    label: "Pacific coast",
    sun: "#ffd37c",
    cloud: "#cfe3e8",
    water: "#126786",
    ink: "#285665",
    wind: "#196c62",
    hazard: "#a83a29",
    ground: "#e3f2ee",
  },
  alpine: {
    label: "Alpine",
    sun: "#efbd63",
    cloud: "#dfe9ff",
    water: "#395ca6",
    ink: "#3c5476",
    wind: "#465d9d",
    hazard: "#974048",
    ground: "#edf2ff",
  },
  ember: {
    label: "Ember",
    sun: "#f5a93e",
    cloud: "#f3dccb",
    water: "#713f76",
    ink: "#704841",
    wind: "#80584a",
    hazard: "#b0392d",
    ground: "#fbefdf",
  },
  ink: {
    label: "Ink",
    sun: "#c3cbc8",
    cloud: "#e7eae8",
    water: "#343b39",
    ink: "#111917",
    wind: "#374441",
    hazard: "#222725",
    ground: "#e8ebe7",
  },
};
/** The dark forecast card uses its own contrast inks; light-background icons retain their palettes. */
export const homePrecipInk = {
  rain: { mark: "#9de8bb", soft: "#69aa85", deep: "#285346", rgb: "157,232,187" },
  snow: { mark: "#fff5e8", soft: "#b8a6c3", deep: "#5b4b68", rgb: "255,245,232" },
};
export const defaultIconStyle = Object.freeze({
  palette: "natural",
  texture: "shaded",
  background: "transparent",
  windDisplay: "both",
  stroke: 1,
  size: 128,
  accent: null,
  paper: null,
});
const chosen = (value, options, fallback) => (options.includes(value) ? value : fallback);
const bounded = (x, min, max, fallback) => (typeof x === "number" && Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : fallback);
const hex = (value) => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : null);
export function iconStyle(raw) {
  const cfg = raw && typeof raw === "object" ? raw : {};
  return {
    palette: typeof cfg.palette === "string" && Object.hasOwn(iconPalettes, cfg.palette) ? cfg.palette : defaultIconStyle.palette,
    texture: chosen(cfg.texture, ["shaded", "flat", "outline"], defaultIconStyle.texture),
    background: chosen(cfg.background, ["transparent", "round", "square"], defaultIconStyle.background),
    windDisplay: chosen(cfg.windDisplay, ["both", "stream", "compass", "off"], defaultIconStyle.windDisplay),
    stroke: bounded(cfg.stroke, 0.7, 2, 1),
    size: Math.round(bounded(cfg.size, 24, 1024, 128)),
    accent: hex(cfg.accent),
    paper: hex(cfg.paper),
  };
}
export function iconColors(style) {
  const base = iconPalettes[style.palette];
  return { ...base, wind: style.accent ?? base.wind, water: style.accent ?? base.water, ground: style.paper ?? base.ground };
}
export function readIconStyle(storage) {
  try {
    return iconStyle(JSON.parse(storage.getItem("regardless.icon-style") ?? "null"));
  } catch {
    return iconStyle();
  }
}
export function saveIconStyle(storage, style) {
  storage.setItem("regardless.icon-style", JSON.stringify(iconStyle(style)));
}

const compass = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
export function windBearing(value) {
  return isNumber(value) ? ((value % 360) + 360) % 360 : null;
}
export function windFrom(value) {
  const degrees = windBearing(value);
  return degrees === null ? "" : compass[Math.round(degrees / 22.5) % 16];
}
export function windSummary({ windKmh, gustKmh, windFromDegrees } = {}, units = "metric") {
  const scale = units === "us" ? 1 / 1.609344 : 1,
    unit = units === "us" ? "mph" : "km/h";
  const from = windFrom(windFromDegrees);
  const speed = isNumber(windKmh) && windKmh >= 0 ? Math.round(windKmh * scale) : null;
  const gust = isNumber(gustKmh) && gustKmh > 0 ? Math.round(gustKmh * scale) : null;
  return [
    speed === null
      ? from
        ? "Wind from " + from
        : ""
      : speed === 0
        ? "Calm"
        : speed + " " + unit + " wind" + (from ? " from " + from : ""),
    gust !== null ? "Gusts " + gust + " " + unit : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** US AQI bands. The app displays a provider estimate, not a new measurement or alert. */
export function aqiBand(value) {
  if (!isNumber(value) || value < 0) return null;
  return value <= 50
    ? { label: "Good", color: "#28724f" }
    : value <= 100
      ? { label: "Moderate", color: "#957000" }
      : value <= 150
        ? { label: "Unhealthy for sensitive groups", color: "#b35515" }
        : value <= 200
          ? { label: "Unhealthy", color: "#a63330" }
          : value <= 300
            ? { label: "Very unhealthy", color: "#75417d" }
            : { label: "Hazardous", color: "#6b2542" };
}
