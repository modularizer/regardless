/** Page elements, choices and the draft shared by the trail report modules. */

export const get = (id) => document.getElementById(id);

export const editor = get("sports-editor"),
  msg = get("sports-editor-message");

export const sports = [
  "Running",
  "Mountain biking",
  "Road cycling",
  "Hiking",
  "Nordic skiing",
  "Alpine skiing",
  "Snowboarding",
  "Trail riding",
];

export const winter = new Set(["Nordic skiing", "Alpine skiing", "Snowboarding", "Snowshoeing"]);

export const metricOptions = {
  snow: [
    ["Snow depth", "cm"],
    ["New snow", "cm"],
    ["Coverage", "%"],
    ["Air temperature", "°C"],
  ],
  trail: [
    ["Mud depth", "cm"],
    ["Standing water", "cm"],
    ["Rideable", "%"],
    ["Air temperature", "°C"],
  ],
};

export const crowdLabels = {
  trail: { empty: "Empty", quiet: "Quiet", busy: "Busy", packed: "Packed" },
  parking: { plenty: "Plenty of spaces", filling: "Filling up", "nearly-full": "Nearly full", full: "Full" },
};

export function crowdSummary(crowds) {
  return [
    crowdLabels.trail[crowds?.trail] && "Trail: " + crowdLabels.trail[crowds.trail],
    crowdLabels.parking[crowds?.parking] && "Parking: " + crowdLabels.parking[crowds.parking],
  ]
    .filter(Boolean)
    .join(" · ");
}

export const dtShort = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export const dtFull = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export function el(tag, text = "", style) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (style) item.className = style;
  return item;
}

export function button(label, action) {
  const item = el("button", label, "secondary");
  item.type = "button";
  item.addEventListener("click", action);
  return item;
}

export const setPressed = (selector, value, key) => {
  for (const item of document.querySelectorAll(selector)) item.setAttribute("aria-pressed", String(item.dataset[key] === value));
};

/** Values that more than one module assigns. */
export const state = {
  kind: "condition",
  sport: "",
  surface: "",
  trailStatus: "",
  crowds: {},
  metrics: [],
  track: undefined,
  photo: undefined,
  photoUrl: undefined,
  photoToken: 0,
  timeBasis: undefined,
  reportView: "condition",
  period: 0,
  reportList: [],
  focusedReport: undefined,
  selectedPin: undefined,
  requestVersion: 0,
  detailVersion: 0,
  saving: false,
  fileBusy: 0,
  retry: undefined,
  committed: undefined,
  draftVersion: 0,
};
