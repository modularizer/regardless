/** Catalog and owner-supplied metadata for archived radar reflectivity images. */
export const radarCatalog = {
  "nexrad-base-reflectivity": {
    kind: "observation",
    label: "Observed NEXRAD base reflectivity",
    source: "NOAA NEXRAD",
    reference: "https://www.ncei.noaa.gov/products/radar/next-generation-weather-radar",
  },
  "hrrr-composite-reflectivity": {
    kind: "forecast",
    label: "HRRR simulated composite reflectivity",
    source: "NOAA NCEP HRRR REFC",
    reference: "https://nomads.ncep.noaa.gov/gribfilter.php?ds=hrrr_2d",
  },
} as const;
type RadarProduct = keyof typeof radarCatalog;
type Kind = "forecast" | "observation";
type LegendStop = { minDbz: number; color: string };
export type RadarMetadata = { product: RadarProduct; station: string | null; legend: LegendStop[] };

export function radarProduct(value: string): RadarProduct | null {
  return Object.hasOwn(radarCatalog, value) ? (value as RadarProduct) : null;
}

export function rasterRadarMetadata(
  productId: string,
  kind: Kind,
  validAt: string,
  issuedAt: string | null,
  value: unknown,
): RadarMetadata | null {
  const product = radarProduct(productId);
  if (!product && value == null) return null;
  if (!product || !value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Radar imports require a recognized radar product and metadata");
  const raw = value as Record<string, unknown>;
  if (radarCatalog[product].kind !== kind) throw new Error("Radar product and observation/forecast kind do not match");
  let station: string | null = null;
  if (product === "nexrad-base-reflectivity") {
    if (typeof raw.station !== "string" || !/^[KPT][A-Z]{3}$/.test(raw.station))
      throw new Error("Observed NEXRAD needs a four-letter station ID");
    station = raw.station;
  } else {
    if (raw.station != null) throw new Error("HRRR forecasts are model grids, not radar stations");
    const run = Date.parse(issuedAt ?? "");
    const lead = (Date.parse(validAt) - run) / 3_600_000;
    if (!Number.isFinite(run) || run % 3_600_000 || !Number.isInteger(lead) || lead < 0 || lead > 48) {
      throw new Error("HRRR surface output needs an hourly model initialization and a whole-hour lead from 0 to 48 hours");
    }
  }
  if (raw.noData !== "transparent" || !Array.isArray(raw.legend) || raw.legend.length < 2 || raw.legend.length > 24) {
    throw new Error("Radar images need a dBZ legend and explicitly transparent no-data");
  }
  let last = -Infinity;
  const legend = raw.legend.map((entry: unknown): LegendStop => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("Invalid radar legend stop");
    const { minDbz, color } = entry as Record<string, unknown>;
    if (
      typeof minDbz !== "number" ||
      !Number.isFinite(minDbz) ||
      minDbz < -50 ||
      minDbz > 100 ||
      minDbz <= last ||
      typeof color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(color)
    )
      throw new Error("Radar legend thresholds must increase and use RGB hex colors");
    last = minDbz;
    return { minDbz, color: color.toLowerCase() };
  });
  return { product, station, legend };
}

export function radarDetails(metadata: RadarMetadata, validAt: string, issuedAt: string | null) {
  return {
    ...metadata,
    ...radarCatalog[metadata.product],
    units: "dBZ" as const,
    noData: "transparent" as const,
    observedAt: metadata.product === "nexrad-base-reflectivity" ? validAt : null,
    runAt: issuedAt,
    leadMinutes: issuedAt === null ? null : (Date.parse(validAt) - Date.parse(issuedAt)) / 60_000,
  };
}
