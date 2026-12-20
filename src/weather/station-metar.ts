/** Decode weather and cloud conditions reported in the body of a METAR, not its remarks. */
export type StationCondition =
  | "clear"
  | "mostlyClear"
  | "partlyCloudy"
  | "overcast"
  | "fog"
  | "rimeFog"
  | "rain"
  | "drizzle"
  | "snow"
  | "freezingRain"
  | "sleet"
  | "thunder";

export interface FogPoint {
  time: string;
  visibilityKm: number | null;
  fog: boolean | null;
  code: string;
  condition?: StationCondition;
}
export const fogCode = /^(?:FG|FZFG|MIFG|BCFG|PRFG)$/;

export function stationCondition(codes: string[], report: string): StationCondition | undefined {
  const weather = [...codes, ...report.split(/\s+/)]
    .map((word) => word.replace(/^[+-]/, ""))
    .filter((word) => /^(?:(?:TS|SH|FZ|MI|BC|PR)?(?:DZ|RA|SN|SG|PL|GR|GS|FG|BR)+|TS)$/.test(word));
  const has = (pattern: RegExp) => weather.some((word) => pattern.test(word));
  if (has(/^TS/)) return "thunder";
  if (has(/FZ(?:RA|DZ)/)) return "freezingRain";
  if (has(/PL|RASN|SNRA/)) return "sleet";
  if (has(/SN|SG/)) return "snow";
  if (has(/RA/)) return "rain";
  if (has(/DZ/)) return "drizzle";
  if (has(/^FZFG$/)) return "rimeFog";
  if (has(fogCode)) return "fog";
  const layers = report.split(/\s+/);
  if (layers.some((word) => /^(?:OVC|BKN|VV)(?:\d{3}|\/{3})(?:CB|TCU)?$/.test(word))) return "overcast";
  if (layers.some((word) => /^SCT\d{3}(?:CB|TCU)?$/.test(word))) return "partlyCloudy";
  if (layers.some((word) => /^FEW\d{3}(?:CB|TCU)?$/.test(word))) return "mostlyClear";
  if (layers.some((word) => /^(?:CLR|SKC|CAVOK|NSC|NCD)$/.test(word))) return "clear";
  return undefined;
}

/** Only a time-stamped report from the selected station can establish fog. */
export function parseStationMetar(report: unknown, stationId: string, visibilityKm: number | null) {
  const text = typeof report === "string" ? (report.split(/\s+RMK\b/i)[0]?.trim() ?? "") : "";
  const station = /^(?:(?:METAR|SPECI)\s+)?([A-Z0-9]{3,12})\s+\d{6}Z\s+(?!NIL\b)/.exec(text)?.[1];
  if (!station || station !== stationId) return { fog: null, code: "", condition: undefined };
  const weather = text
    .split(/\s+/)
    .filter((word) => /^(?:VCFG|BR|FU|(?:FG|FZFG|MIFG|BCFG|PRFG)|[+-]?(?:(?:TS|SH|FZ)?(?:DZ|RA|SN|SG|PL|GR|GS)+|TS))$/.test(word));
  return {
    fog: weather.some((word) => fogCode.test(word)) ? true : weather.length || visibilityKm !== null ? false : null,
    code: [...new Set(weather)].join(" "),
    condition: stationCondition([], text),
  };
}
