import { createHash } from "node:crypto";
import { searchBlueskyReports } from "./bluesky.js";
import { searchCommonsReports } from "./commons.js";
import { configuredWeatherFeeds, searchWeatherFeeds } from "./feeds.js";
import type { PublicWeatherReport } from "./types.js";

export class PublicWeatherError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function publicWeatherCatalog() {
  return [
    { id: "bluesky", label: "Bluesky", kind: "social" },
    { id: "commons", label: "Wikimedia Commons", kind: "site" },
    ...configuredWeatherFeeds(),
  ];
}
export const publicWeatherId = (report: PublicWeatherReport) => createHash("sha256").update(report.url).digest("hex");
const allowedKinds = ["social", "news", "site"] as const;
let inFlight = 0;
const requests: number[] = [];
export async function discoverPublicWeather(input: unknown) {
  const now = Date.now();
  while (requests.length && requests[0]! <= now - 60_000) requests.shift();
  if (inFlight >= 3 || requests.length >= 12) throw new PublicWeatherError("Public source search is busy. Try again in a minute.", 429);
  inFlight++;
  try {
    return await collect(input, () => requests.push(now));
  } finally {
    inFlight--;
  }
}
async function collect(input: unknown, requested: () => void) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new PublicWeatherError("Provide a weather topic or place.");
  const { query, kind, sourceId, limit = 9, photosOnly = false, ...extra } = input as Record<string, unknown>;
  if (
    Object.keys(extra).length ||
    typeof query !== "string" ||
    query.trim().length < 2 ||
    query.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(query) ||
    (kind !== undefined && !allowedKinds.some((k) => k === kind)) ||
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 18 ||
    typeof photosOnly !== "boolean"
  )
    throw new PublicWeatherError("Use a short weather search, optional source type and up to 18 results.");
  const feeds = configuredWeatherFeeds();
  const all = publicWeatherCatalog();
  if (sourceId !== undefined && !all.some((x) => x.id === sourceId))
    throw new PublicWeatherError("Choose a source from the source catalog.");
  const use = all.filter((x) => (!kind || x.kind === kind) && (!sourceId || x.id === sourceId));
  const q = query.trim(),
    candidateLimit = photosOnly ? Math.max(9, limit) : limit;
  if (use.length) requested();
  const results = await Promise.all(
    use.map(async (source) => {
      try {
        const input = { query: q, limit: candidateLimit };
        const found = await (source.id === "bluesky"
          ? searchBlueskyReports(input)
          : source.id === "commons"
            ? searchCommonsReports(input)
            : searchWeatherFeeds({ ...input, sourceId: source.id }));
        return {
          source,
          found: found.filter(
            (report) => (!photosOnly || report.photoCount > 0) && report.sourceId === source.id && typeof report.url === "string",
          ),
          status: "ok" as const,
        };
      } catch {
        return { source, found: [], status: "unavailable" as const };
      }
    }),
  );
  const selected = new Map<string, PublicWeatherReport>();
  // Interleave sources so a single provider cannot fill the whole view.
  for (let i = 0; i < candidateLimit && selected.size < limit; i++)
    for (const group of results) {
      const report = group.found[i];
      if (!report || selected.size >= limit) continue;
      try {
        const url = new URL(report.url);
        if (url.protocol !== "https:" || url.username || url.password || url.port) continue;
        url.hash = "";
        const normalized = url.href;
        if (!selected.has(normalized)) selected.set(normalized, { ...report, url: normalized });
      } catch {
        /* Reject malformed identifiers. */
      }
    }
  return {
    reports: [...selected.values()].map((r) => ({ ...r, id: publicWeatherId(r), trust: "unverified" as const })),
    sources: results.map((r) => ({ id: r.source.id, label: r.source.label, status: r.status })),
    ...(kind === "news" && !feeds.some((f) => f.kind === "news") ? { notice: "No news feeds configured on this server." } : {}),
  };
}
