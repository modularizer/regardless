/** Portable, conservative labelled-instrument parsing. */
const definitions = {
  temperature: {
    pattern: /^(?:outdoor |indoor |air )?(?:temperature|temp)\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(°\s*[CF]|deg\s*[CF]|[CF])$/i,
    unit: "°C",
    range: [-100, 80],
  },
  humidity: {
    pattern: /^(?:relative |outdoor |indoor )?(?:humidity|RH)\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(%\s*(?:RH)?|percent)$/i,
    unit: "%",
    range: [0, 100],
  },
  pressure: {
    pattern: /^(?:barometric |air )?(?:pressure|barometer)\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(hpa|mbar|kpa|inhg)$/i,
    unit: "hPa",
    range: [250, 1200],
  },
  windSpeed: {
    pattern: /^(?:wind speed|wind)\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(mph|km\s*\/\s*h|m\s*\/\s*s|kt|knots)$/i,
    unit: "km/h",
    range: [0, 600],
  },
  precipitation: {
    pattern: /^(?:precipitation|rainfall|rain total)\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(mm|cm|in|inches|")$/i,
    unit: "mm",
    range: [0, 5000],
  },
  snowDepth: { pattern: /^snow depth\b\s*[:=]?\s*([+-]?\d{1,4}(?:[.,]\d{1,3})?)\s*(mm|cm|in|inches|")$/i, unit: "cm", range: [0, 2000] },
} as const;
export type MeasurementName = keyof typeof definitions;
export interface VisibleMeasurement {
  metric: MeasurementName;
  rawText: string;
  shownValue: number;
  shownUnit: string;
  value: number;
  unit: string;
  confidence?: number;
}
export function parseVisibleMeasurement(rawText: string, confidence?: number): VisibleMeasurement | null {
  if (!rawText || rawText.length > 180 || /[\x00-\x1f\x7f]/.test(rawText)) return null;
  const candidate = rawText.trim().replaceAll("−", "-");
  for (const metric of Object.keys(definitions) as MeasurementName[]) {
    const def = definitions[metric],
      match = def.pattern.exec(candidate);
    if (!match?.[1] || !match[2]) continue;
    const shownValue = Number(match[1].replace(",", "."));
    const u = match[2].toLowerCase().replaceAll(/\s/g, "");
    const shownUnit = match[2];
    let value = shownValue;
    if (metric === "temperature" && u.endsWith("f")) value = (value - 32) / 1.8;
    if (metric === "pressure" && u === "kpa") value *= 10;
    if (metric === "pressure" && u === "inhg") value *= 33.8638866667;
    if (metric === "windSpeed" && u === "mph") value *= 1.609344;
    if (metric === "windSpeed" && u === "m/s") value *= 3.6;
    if (metric === "windSpeed" && (u === "kt" || u === "knots")) value *= 1.852;
    if (metric === "precipitation" && u === "cm") value *= 10;
    if (metric === "precipitation" && ["in", "inches", '"'].includes(u)) value *= 25.4;
    if (metric === "snowDepth" && u === "mm") value /= 10;
    if (metric === "snowDepth" && ["in", "inches", '"'].includes(u)) value *= 2.54;
    if (!Number.isFinite(value) || value < def.range[0] || value > def.range[1]) return null;
    value = Math.round(value * 10000) / 10000;
    return { metric, rawText, shownValue, shownUnit, value, unit: def.unit, ...(confidence === undefined ? {} : { confidence }) };
  }
  return null;
}
/** A repeated label is skipped, never guessed as e.g. the latest or outdoor value. */
export function measurementsFromTranscript(input: string) {
  const byMetric = new Map<MeasurementName, { rawText: string }>();
  const ambiguous = new Set<MeasurementName>();
  for (const rawText of input.split(/\r?\n/)) {
    const result = parseVisibleMeasurement(rawText);
    if (!result) continue;
    if (byMetric.has(result.metric)) ambiguous.add(result.metric);
    else byMetric.set(result.metric, { rawText: result.rawText });
  }
  return [...byMetric.entries()].flatMap(([key, row]) => (ambiguous.has(key) ? [] : [row]));
}
