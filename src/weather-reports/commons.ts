/** One fixed public MediaWiki API, source metadata only. No remote HTML or image processing. */
import { items, record } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";
import type { PublicWeatherReport } from "./types.js";

const clean = (value: unknown, max: number) =>
  typeof value === "string"
    ? value
        .replace(/<[^<>]*>/g, " ")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
const hasRaster = (mime: unknown) => mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";
const trustedThumb = (value: unknown) => {
  if (typeof value !== "string" || value.length > 1400) return null;
  try {
    const url = new URL(value);
    return url.origin === "https://upload.wikimedia.org" &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith("/wikipedia/commons/thumb/") &&
      /\.(?:png|jpe?g|webp)$/i.test(url.pathname)
      ? url.href
      : null;
  } catch {
    return null;
  }
};
export function commonsReports(raw: unknown, limit: number): PublicWeatherReport[] {
  return items(record(record(raw).query).pages)
    .slice(0, 20)
    .flatMap((value): PublicWeatherReport[] => {
      const page = record(value),
        title = clean(page.title, 220);
      const info = record(items(page.imageinfo)[0]);
      if (
        !/^File:/i.test(title) ||
        !hasRaster(info.mime) ||
        typeof page.pageid !== "number" ||
        !Number.isSafeInteger(page.pageid) ||
        page.pageid < 1
      )
        return [];
      const meta = record(info.extmetadata);
      const license = clean(record(meta.LicenseShortName).value, 60);
      if (!/^(?:CC(?:0| BY(?:-SA)?)(?: \d(?:\.\d)?)?|Public domain|PDM(?: \d(?:\.\d)?)?)$/i.test(license)) return [];
      const credit = clean(record(meta.Artist).value, 120);
      const thumbnail = trustedThumb(info.thumburl);
      return [
        {
          sourceId: "commons",
          sourceLabel: "Wikimedia Commons",
          kind: "site",
          url: "https://commons.wikimedia.org/?curid=" + page.pageid,
          title: title.slice(5).replace(/\.[a-z0-9]+$/i, ""),
          snippet: "Photo reference, not a verified weather observation.",
          publishedAt: null,
          photoCount: 1,
          ...(thumbnail && credit ? { photo: { thumbnail, credit, license } } : {}),
        },
      ];
    })
    .slice(0, limit);
}
export async function searchCommonsReports({ query, limit }: { query: string; limit: number }): Promise<PublicWeatherReport[]> {
  // Quote the search phrase; do not treat user syntax as Wikimedia search operators.
  const terms = query
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!terms) return [];
  const url = sourceURL("https://commons.wikimedia.org/w/api.php", {
    action: "query",
    generator: "search",
    gsrnamespace: 6,
    gsrsearch: terms,
    gsrlimit: Math.min(12, limit),
    maxlag: 5,
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: 420,
    iiextmetadatafilter: "Artist|LicenseShortName",
    format: "json",
    formatversion: 2,
  });
  const raw = JSON.parse((await getSource(url, 10 * 60_000)).body);
  if (record(raw).error) throw new Error("Commons search is temporarily unavailable.");
  return commonsReports(raw, limit);
}
