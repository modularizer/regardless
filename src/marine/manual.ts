/** Private observer-entered marine context. Numbers stay in metric; labels are not inferred measurements. */
export const marineLimits = {
  waterTemperatureC: [-10, 75],
  waterVisibilityM: [0, 200],
  waveHeightM: [0, 40],
  tideHeightM: [-15, 25],
  wavePeriodS: [0.1, 120],
} as const;
const marineLabels = {
  clarity: ["clear", "hazy", "murky"],
  surf: ["flat", "breaking", "rough", "heavy"],
  shoreWind: ["onshore", "offshore", "alongshore", "calm"],
  chop: ["glassy", "light", "moderate", "heavy"],
} as const;
type Numeric = Partial<Record<keyof typeof marineLimits, number>>;
type Labels = { -readonly [K in keyof typeof marineLabels]?: (typeof marineLabels)[K][number] };
export type MarineDetails = Numeric & Labels & { tideDatum?: string };

function allowedValue<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}

export function parseMarineDetails(input: unknown): MarineDetails {
  if (input === undefined) return {};
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Ocean details must be an object.");
  const output: MarineDetails = {};
  for (const [key, value] of Object.entries(input)) {
    switch (key) {
      case "waterTemperatureC":
      case "waterVisibilityM":
      case "waveHeightM":
      case "tideHeightM":
      case "wavePeriodS": {
        const [low, high] = marineLimits[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high)
          throw new Error("An ocean reading is out of range. Check the value and unit.");
        output[key] = value === 0 ? 0 : value;
        break;
      }
      case "clarity":
        if (!allowedValue(marineLabels.clarity, value)) throw new Error("Choose a valid water clarity.");
        output.clarity = value;
        break;
      case "surf":
        if (!allowedValue(marineLabels.surf, value)) throw new Error("Choose a valid surf condition.");
        output.surf = value;
        break;
      case "shoreWind":
        if (!allowedValue(marineLabels.shoreWind, value)) throw new Error("Choose a valid wind direction relative to shore.");
        output.shoreWind = value;
        break;
      case "chop":
        if (!allowedValue(marineLabels.chop, value)) throw new Error("Choose a valid surface condition.");
        output.chop = value;
        break;
      case "tideDatum":
        if (typeof value !== "string" || !value.trim() || value.length > 60 || /[\u0000-\u001f\u007f]/.test(value))
          throw new Error("Enter a tide reference such as MLLW or local chart datum.");
        output.tideDatum = value.trim();
        break;
      default:
        throw new Error("Unknown ocean detail.");
    }
  }
  if (output.tideHeightM !== undefined && !output.tideDatum)
    throw new Error("Tide height needs a reference (for example MLLW or local chart datum).");
  if (output.tideHeightM === undefined && output.tideDatum) throw new Error("Add the tide height for that reference.");
  return output;
}
