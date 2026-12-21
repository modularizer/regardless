import { getArchivedProviderResponse, providerDatabase, saveProviderResponse } from "../weather/provider-archive.js";
/** Read-only discovery through Bluesky's fixed public AppView search endpoint. */
import type { PublicWeatherReport } from "./types.js";

const endpoint = "https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts";
const postUri = /^at:\/\/(did:[a-z]+:[A-Za-z0-9._:-]{1,180})\/app\.bsky\.feed\.post\/([A-Za-z0-9_~-][A-Za-z0-9_.:~-]{0,127})$/;
const maximumPosts = 20;
const maximumResponseBytes = 256_000;

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};

function imageCount(embed: unknown): number {
  const view = object(embed);
  const imageView = view.$type === "app.bsky.embed.recordWithMedia#view" ? object(view.media) : view;
  if (imageView.$type !== "app.bsky.embed.images#view" || !Array.isArray(imageView.images)) return 0;
  return Math.min(imageView.images.length, 4);
}

function postTimestamp(record: unknown): string | null {
  const { createdAt } = object(record);
  // Indexing time is not publication time; do not silently substitute it.
  if (
    typeof createdAt !== "string" ||
    createdAt.length > 40 ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(createdAt)
  )
    return null;
  const value = Date.parse(createdAt);
  return Number.isFinite(value) ? new Date(value).toISOString() : null;
}

const weatherWords =
  /\b(?:weather|storm\w*|rain\w*|snow\w*|hail\w*|tornado\w*|thunder\w*|lightning|wind\w*|gust\w*|flood\w*|fog\w*|freez\w*|frozen|frost\w*|ice|icy|temperature\w*|precipitation|avalanche\w*|heat\w*|hurricane\w*|blizzard\w*|wildfire\w*|smoke|aurora|pollen|drizzle)\b/iu;
const genericSnippet = "Public post matching your search. Open Bluesky to read it.";

function weatherExcerpt(record: unknown): string {
  const { text } = object(record);
  if (typeof text !== "string") return genericSnippet;
  const safe = text
    .slice(0, 2_000)
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>()]+/giu, " ")
    .replace(/[\w.!#$%&'*+/=?^_`{|}~-]+@[\w.-]+\.[a-z]{2,}/giu, " ")
    .replace(/@[\p{L}\p{N}_.-]+/gu, " ")
    .replace(/\b(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?::\d+)?(?:\/[^\s<>()]*)?/gu, " ")
    .replace(/\b(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, " ")
    .replace(/[+-]?\d{1,3}\.\d+\s*[,;]\s*[+-]?\d{1,3}\.\d+/g, " ")
    .replace(/[\p{Cc}\p{Cf}<>]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const weather = weatherWords.exec(safe);
  if (!weather || safe.length <= weather[0].length) return genericSnippet;
  // Return only a small window around the weather term, not the complete post.
  const leading = Array.from(safe.slice(0, weather.index));
  const base = leading.length > 25 ? leading.length - 25 : 0;
  const chars = Array.from(safe);
  const end = Math.min(chars.length - (base === 0 ? 1 : 0), base + (base > 0 ? 148 : 149));
  const excerpt = chars
    .slice(base, end)
    .join("")
    .trim()
    .replace(/^[,;:]+|[,;:]+$/g, "");
  return (base > 0 ? "…" : "") + excerpt + (end < chars.length ? "…" : "");
}

function normalizePost(input: unknown): PublicWeatherReport | undefined {
  const post = object(input);
  const route = typeof post.uri === "string" && post.uri.length <= 350 ? postUri.exec(post.uri) : null;
  if (!route?.[1] || !route[2]) return undefined;
  const photoCount = imageCount(post.embed);
  return {
    sourceId: "bluesky",
    sourceLabel: "Bluesky",
    kind: "social",
    url: `https://bsky.app/profile/${route[1]}/post/${route[2]}`,
    title: photoCount ? "Bluesky photo post" : "Bluesky post",
    snippet: weatherExcerpt(post.record),
    publishedAt: postTimestamp(post.record),
    photoCount,
  };
}

async function responseBytes(response: Response): Promise<Buffer> {
  if (!response.body || Number(response.headers.get("content-length")) > maximumResponseBytes) {
    await response.body?.cancel();
    throw new Error("Bluesky search response exceeded its size limit.");
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) return Buffer.concat(chunks, size);
      size += item.value.byteLength;
      if (size > maximumResponseBytes) throw new Error("Bluesky search response exceeded its size limit.");
      chunks.push(Buffer.from(item.value));
    }
  } finally {
    await reader.cancel();
  }
}

let backoffUntil = 0;
function nextAllowed(retryAfter: string | null, now: number): number {
  const proposed =
    retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : retryAfter ? Date.parse(retryAfter) - now : 60_000;
  return now + (Number.isFinite(proposed) ? Math.max(1_000, proposed) : 60_000);
}

/** Search a single page. No sessions, credentials, profile collection, media fetches, retries, or alternative hosts. */
export async function searchBlueskyReports(
  input: { query: string; limit: number },
  fetchImpl?: typeof fetch,
): Promise<PublicWeatherReport[]> {
  const query = input.query.trim();
  if (!query || query.length > 160 || /[\x00-\x1f\x7f]/.test(query) || !Number.isSafeInteger(input.limit) || input.limit < 1)
    throw new Error("Choose a short Bluesky search and a positive result limit.");
  if (Date.now() < backoffUntil) throw new Error("Bluesky search is temporarily rate limited.");
  const limit = Math.min(maximumPosts, input.limit);
  const url = new URL(endpoint);
  url.searchParams.set("q", query);
  url.searchParams.set("sort", "latest");
  url.searchParams.set("limit", String(limit));
  // An injected fetcher exists only for fixture tests, never for production routes.
  const db = fetchImpl ? null : providerDatabase();
  const cached = db ? await getArchivedProviderResponse(db, url) : null;
  let bytes: Buffer;
  if (cached) bytes = Buffer.from(cached.body);
  else {
    const response = await (fetchImpl ?? fetch)(url, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      if (response.status === 429) backoffUntil = Math.max(backoffUntil, nextAllowed(response.headers.get("retry-after"), Date.now()));
      await response.body?.cancel();
      const reason =
        response.status === 429
          ? "Bluesky search is temporarily rate limited."
          : response.status === 401 || response.status === 403
            ? "Bluesky did not allow unauthenticated search."
            : "Bluesky public search is unavailable.";
      throw new Error(reason);
    }
    bytes = await responseBytes(response);
    if (db) {
      const now = Date.now();
      const receipt = await saveProviderResponse(db, url, {
        body: bytes,
        status: response.status,
        contentType: response.headers.get("content-type"),
        retrievedAt: new Date(now).toISOString(),
        expires: now + 60_000,
      });
      bytes = Buffer.from(receipt.body);
    }
  }
  const { posts } = object(JSON.parse(bytes.toString("utf8")));
  if (!Array.isArray(posts)) throw new Error("Bluesky returned an unexpected search response.");
  const found: PublicWeatherReport[] = [];
  const seen = new Set<string>();
  for (const item of posts.slice(0, maximumPosts)) {
    const report = normalizePost(item);
    if (!report || seen.has(report.url)) continue;
    found.push(report);
    seen.add(report.url);
    if (found.length === limit) break;
  }
  return found;
}
