import { displayWeatherTemperature, weatherTemperatureSuffix } from "./weather-units.js";
/** One selected date on Home. Data adapters can add layers without making new calendars. */
import { dateText } from "./same-date-weather.js";

const node = (tag, cls, value) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (value !== undefined) item.textContent = value;
  return item;
};
const text = (value, max = 500) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const dateClock = (time, timezone) =>
  new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(time));

export function homeTimelineLayer(question) {
  const m = question
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "")
    .match(/^(?:(?:please )?(?:show(?: me)?|open|view) )?(?:my )?(timeline|recordings|weather log|outfits|outfit history)$/);
  if (!m) return /^(?:show(?: me)? )?what (?:i wore|did i wear)[.!?]*$/.test(question.trim().toLowerCase()) ? "outfits" : null;
  if (m[1] === "outfits" || m[1] === "outfit history") return "outfits";
  return "log";
}

export function journalTimelineEntries(records, outfitsOnly = false) {
  return (Array.isArray(records) ? records : []).flatMap((item) => {
    if (!item || typeof item.validAt !== "string" || !Number.isFinite(Date.parse(item.validAt))) return [];
    const attire = text(item.clothing);
    const garments = Array.isArray(item.wardrobe) ? item.wardrobe : [];
    const labels = (...states) =>
      garments
        .filter((garment) => states.includes(garment?.state))
        .map((garment) => text(garment.label, 90))
        .filter(Boolean)
        .join(", ");
    const outfit = attire || labels("wear");
    const kept = text(item.layersKeptOn, 120) || labels("kept");
    const takenOff = text(item.layersTakenOff, 120) || labels("removed");
    const added = text(item.layersAdded, 120) || labels("added");
    if (outfitsOnly && (!(outfit || kept || takenOff || added) || item.kind !== "observation")) return [];
    const forecast = item.kind === "forecast";
    const activity = text(item.activity, 120);
    const notes = text(item.notes);
    const comfort = new Map([
      ["warm", "Warm"],
      ["cold", "Cold"],
      ["just-right", "Just right"],
    ]).get(item.comfort);
    const measurements = item.measurements ?? {};
    const facts = [
      outfit,
      comfort,
      Number.isFinite(measurements.temperatureC) ? Math.round(displayWeatherTemperature(measurements.temperatureC)) + "°" + weatherTemperatureSuffix() : "",
      Number.isFinite(measurements.windSpeedKmh) ? "Wind " + Math.round(measurements.windSpeedKmh / 1.609344) + " mph" : "",
      kept ? "Kept on: " + kept : "",
      takenOff ? "Took off: " + takenOff : "",
      added ? "Added: " + added : "",
    ].filter(Boolean);
    return [
      {
        id: text(item.id, 90),
        at: item.validAt,
        kind: forecast ? "forecast" : "recorded",
        title: activity || (forecast ? "Personal forecast" : outfitsOnly || outfit ? "What you wore" : "Weather recording"),
        facts,
        notes,
      },
    ];
  });
}

export function mountHomeTimeline({ root, layers, onOpenChange }) {
  const week = root.closest(".home-week");
  const list = root.querySelector("ol");
  const title = root.querySelector("h2");
  const date = root.querySelector("time");
  const status = root.querySelector("[role=status]");
  const closeButton = root.querySelector("[data-timeline-close]");
  let selected, layer, key, pending;

  function draw(items, timezone) {
    const valid = items.filter((entry) => Number.isFinite(Date.parse(entry.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const rows = valid.map((entry) => {
      const row = node("li", "home-timeline-entry");
      row.dataset.kind = entry.kind;
      const clock = entry.allDay
        ? "All day"
        : dateClock(entry.at, timezone) + (Number.isFinite(Date.parse(entry.endsAt)) ? "–" + dateClock(entry.endsAt, timezone) : "");
      const when = node("time", null, clock);
      when.dateTime = entry.allDay ? selected.date : entry.at;
      const details = node("div");
      details.append(node("h3", null, entry.title));
      if (entry.kind === "forecast" && entry.title !== "Personal forecast")
        details.append(node("small", "timeline-kind", "Personal forecast"));
      if (entry.facts?.length) details.append(node("p", "timeline-facts", entry.facts.join(" · ")));
      if (entry.notes) details.append(node("p", "timeline-notes", entry.notes));
      row.append(when, details);
      return row;
    });
    list.replaceChildren(...rows);
    return rows.length;
  }

  function refresh() {
    if (!selected || !layer) return;
    const current = selected;
    const currentLayer = layer;
    const next = [current.date, current.placeKey, currentLayer].join("/");
    if (key === next) return;
    key = next;
    pending?.abort();
    const req = new AbortController();
    pending = req;
    const adapter = layers[currentLayer];
    date.dateTime = current.date;
    date.textContent = dateText(current.date, { weekday: "long", month: "short", day: "numeric" });
    title.textContent = adapter.title;
    list.replaceChildren();
    status.textContent = "Loading…";
    void adapter
      .load(current, req.signal)
      .then(({ entries, truncated }) => {
        if (req.signal.aborted) return;
        status.textContent = draw(entries, current.timezone) ? (truncated ? "Showing up to 100 entries." : "") : adapter.empty;
      })
      .catch(() => {
        if (req.signal.aborted) return;
        status.textContent = "Couldn’t load this timeline.";
        key = null;
      });
  }
  function close() {
    if (root.hidden) return;
    pending?.abort();
    layer = key = null;
    list.replaceChildren();
    root.hidden = true;
    week.classList.remove("timeline-open");
    onOpenChange(false);
  }
  closeButton.addEventListener("click", () => {
    close();
    document.getElementById("home-question")?.focus({ preventScroll: true });
  });
  return {
    open(name) {
      if (!Object.hasOwn(layers, name)) return false;
      layer = name;
      root.hidden = false;
      week.classList.add("timeline-open");
      onOpenChange(true);
      refresh();
      return true;
    },
    close,
    select(context) {
      selected = context;
      refresh();
    },
  };
}
