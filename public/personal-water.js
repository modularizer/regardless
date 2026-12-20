/** Marine and lake ice fields for a log entry. */
import { get, node, numericText, shared } from "./personal-weather-state.js";

const feetPerMeter = 3.280839895;

export const marineNumbers = [
  ["waterTemperatureC", "Water temperature", "°C", "°F", (v) => (v * 9) / 5 + 32, (v) => ((v - 32) * 5) / 9],
  ["waterVisibilityM", "Water visibility", "m", "ft", (v) => v * feetPerMeter, (v) => v / feetPerMeter],
  ["waveHeightM", "Wave height", "m", "ft", (v) => v * feetPerMeter, (v) => v / feetPerMeter],
  ["wavePeriodS", "Wave period", "s", "s", (v) => v, (v) => v],
  ["tideHeightM", "Tide height", "m", "ft", (v) => v * feetPerMeter, (v) => v / feetPerMeter],
];

export const marineChoices = [
  ["clarity", "Clarity", ["clear", "hazy", "murky"]],
  ["surf", "Surf", ["flat", "breaking", "rough", "heavy"]],
  ["shoreWind", "Wind relative to shore", ["onshore", "offshore", "alongshore", "calm"]],
  ["chop", "Chop", ["glassy", "light", "moderate", "heavy"]],
];

export const iceNumbers = [
  ["coveragePct", "Ice coverage", "%", "%", (v) => v, (v) => v],
  ["minThicknessCm", "Thinnest", "cm", "in", (v) => v / 2.54, (v) => v * 2.54],
  ["maxThicknessCm", "Thickest", "cm", "in", (v) => v / 2.54, (v) => v * 2.54],
  ["averageThicknessCm", "Average thickness", "cm", "in", (v) => v / 2.54, (v) => v * 2.54],
];

const waterPicks = { marine: new Map(), ice: new Map() };

const waterChoices = new Map();

const datumId = "personal-tide-datum";

export function waterSummary(record, fields, units) {
  return fields.flatMap((field) =>
    Number.isFinite(record[field[0]])
      ? [
          field[1] +
            ": " +
            numericText(record[field[0]], field, units) +
            (field[0] === "tideHeightM" && record.tideDatum ? " (" + record.tideDatum + ")" : ""),
        ]
      : [],
  );
}

export function readWater(panel) {
  const values = {};
  const items = waterPicks[panel];
  for (const [key, { input, field }] of items)
    if (input.value !== "") {
      values[key] = shared.context.units === "us" ? field[5](input.valueAsNumber) : input.valueAsNumber;
    }
  if (panel === "marine") {
    for (const [key, { selected }] of waterChoices) if (selected) values[key] = selected;
    const datum = get(datumId)?.value.trim();
    if (datum && Object.hasOwn(values, "tideHeightM")) values.tideDatum = datum;
  } else {
    const spots = [...get("personal-ice-spots").querySelectorAll("[data-ice-spot]")].flatMap((row) => {
      const label = row.querySelector("[data-spot-label]").value.trim();
      const thickness = row.querySelector("[data-spot-thickness]");
      const latitude = row.querySelector("[data-spot-latitude]");
      const longitude = row.querySelector("[data-spot-longitude]");
      if (!label && !thickness.value && !latitude.value && !longitude.value) return [];
      return [
        {
          ...(label ? { label } : {}),
          ...(latitude.value ? { latitude: latitude.valueAsNumber } : {}),
          ...(longitude.value ? { longitude: longitude.valueAsNumber } : {}),
          thicknessCm: shared.context.units === "us" ? thickness.valueAsNumber * 2.54 : thickness.valueAsNumber,
        },
      ];
    });
    if (spots.length) values.spots = spots;
  }
  return values;
}

export function updateWater() {
  if (!shared.context) return;
  for (const panel of ["marine", "ice"]) {
    for (const { input, pick, field } of waterPicks[panel].values()) {
      const unit = shared.context.units === "us" ? field[3] : field[2];
      pick.textContent = field[1] + (input.value !== "" ? " · " + input.value + " " + unit : "");
    }
    const count = Object.keys(readWater(panel)).filter((key) => key !== "tideDatum").length;
    get("personal-" + panel + "-summary").textContent = (panel === "marine" ? "Ocean" : "Lake ice") + (count ? " · " + count : "");
  }
}

export function labelledInput(label, id, group, type) {
  const input = node("input", "");
  input.type = type;
  input.id = id;
  if (type === "number") {
    input.inputMode = "decimal";
    input.step = "any";
  }
  const name = node("label", label);
  name.htmlFor = id;
  group.append(name, input);
  return input;
}

export function resetWaterEditors(forecast) {
  get("personal-ice-summary").hidden = forecast;
  get("personal-ice-spots").replaceChildren();
  get("personal-add-ice-spot").disabled = false;
  get("personal-marine-hint").textContent = forecast
    ? "Your forecast for this place and time."
    : "Your measurements and observations for this place and time.";
  waterChoices.clear();
  for (const [panel, fields] of [
    ["marine", marineNumbers],
    ["ice", iceNumbers],
  ]) {
    const host = get("personal-" + panel + "-editor");
    const picks = node("div", "", "quick-log-picks"),
      entry = node("div", "", "water-log-entry");
    host.replaceChildren(picks, entry);
    waterPicks[panel].clear();
    for (const field of fields) {
      const [key, label] = field;
      const slot = node("div", ""),
        id = "personal-water-" + key;
      slot.hidden = true;
      const input = labelledInput(label + " (" + (shared.context.units === "us" ? field[3] : field[2]) + ")", id, slot, "number");
      if (key !== "tideHeightM" && key !== "waterTemperatureC") input.min = "0";
      if (key === "coveragePct") input.max = "100";
      if (key === "tideHeightM") {
        const datum = labelledInput("Tide reference", datumId, slot, "text");
        datum.placeholder = "e.g. MLLW or local chart datum";
        datum.maxLength = 60;
      }
      const pick = node("button", label, "secondary");
      pick.type = "button";
      pick.setAttribute("aria-pressed", "false");
      pick.setAttribute("aria-controls", id);
      pick.addEventListener("click", () => {
        for (const [other, { slot, pick }] of waterPicks[panel]) {
          slot.hidden = other !== key;
          pick.setAttribute("aria-pressed", String(other === key));
        }
        input.focus();
      });
      picks.append(pick);
      entry.append(slot);
      waterPicks[panel].set(key, { field, input, pick, slot });
    }
    if (panel === "marine")
      for (const [key, label, choices] of marineChoices) {
        const row = node("div", "", "water-choice-row");
        row.append(node("strong", label));
        const buttons = node("div", "", "quick-log-picks");
        buttons.setAttribute("role", "group");
        buttons.setAttribute("aria-label", label);
        const state = { selected: "" };
        waterChoices.set(key, state);
        for (const choice of choices) {
          const button = node("button", choice[0].toUpperCase() + choice.slice(1), "secondary");
          button.type = "button";
          button.setAttribute("aria-pressed", "false");
          button.addEventListener("click", () => {
            state.selected = state.selected === choice ? "" : choice;
            for (const option of buttons.children) option.setAttribute("aria-pressed", String(option === button && state.selected !== ""));
            updateWater();
          });
          buttons.append(button);
        }
        row.append(buttons);
        host.append(row);
      }
  }
}

let iceSpotNumber = 0;

export function addIceSpot() {
  const spots = get("personal-ice-spots"),
    add = get("personal-add-ice-spot");
  if (spots.childElementCount >= 20) return;
  const row = node("fieldset", "", "ice-spot");
  row.dataset.iceSpot = "";
  const sequence = ++iceSpotNumber;
  row.append(node("legend", "Spot " + (spots.childElementCount + 1)));
  const label = labelledInput("Location name", "ice-spot-name-" + sequence, row, "text");
  label.dataset.spotLabel = "";
  label.maxLength = 100;
  label.placeholder = "e.g. North dock";
  const thickness = labelledInput(
    "Thickness (" + (shared.context.units === "us" ? "in" : "cm") + ")",
    "ice-spot-thickness-" + sequence,
    row,
    "number",
  );
  thickness.dataset.spotThickness = "";
  thickness.min = "0";
  const coords = node("div", "", "ice-coordinates");
  for (const [key, max] of [
    ["Latitude", 90],
    ["Longitude", 180],
  ]) {
    const cell = node("div", ""),
      input = labelledInput(key + " (optional)", "ice-spot-" + key.toLowerCase() + "-" + sequence, cell, "number");
    input.min = String(-max);
    input.max = String(max);
    input.dataset["spot" + key] = "";
    coords.append(cell);
  }
  row.append(coords);
  const remove = node("button", "Remove spot", "secondary");
  remove.type = "button";
  remove.addEventListener("click", () => {
    row.remove();
    add.disabled = false;
    [...spots.children].forEach((spot, index) => {
      spot.querySelector("legend").textContent = "Spot " + (index + 1);
    });
    updateWater();
    add.focus();
  });
  row.append(remove);
  spots.append(row);
  add.disabled = spots.childElementCount >= 20;
  label.focus();
}
