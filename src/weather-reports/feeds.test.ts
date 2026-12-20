import { afterEach, describe, expect, it, vi } from "vitest";
import { configuredWeatherFeeds, searchWeatherFeeds } from "./feeds.js";

const env = "REGARDLESS_PUBLIC_WEATHER_FEEDS";
const sample = { id: "local", label: "Local News", kind: "news", url: "https://publisher.example/rss" };
const other = { id: "photos", label: "Local Blog", kind: "site", url: "https://photos.example/feeds/atom.xml" };
const xml = (body: string, type = "application/rss+xml") => new Response(body, { headers: { "content-type": type } });
const rss =
  '<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>News</title><item><title>Snow &amp; hail in Bend</title><link>https://publisher.example/snow#photo</link><description><![CDATA[<p>Fresh snow</p><script>alert(1)</script>]]></description><pubDate>Wed, 25 Nov 2026 00:00:00 GMT</pubDate><media:thumbnail url="https://publisher.example/snow.jpg" /></item><item><title>Election update</title><link>/election</link></item></channel></rss>';
const atom =
  '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Bend hail</title><summary type="html">Trees &lt;b&gt;and&lt;/b&gt; hail</summary><link rel="self" href="/internal"/><link rel="alternate" href="../hail" /><link rel="enclosure" type="image/jpeg" href="/hail.jpg"/><updated>2026-11-26T01:02:00+00:00</updated></entry></feed>';
afterEach(() => vi.unstubAllEnvs());

describe("configured public weather feeds", () => {
  it("lists the default NOAA source, supports opt-out and exposes no feed URLs", () => {
    vi.stubEnv(env, undefined);
    expect(configuredWeatherFeeds()).toEqual([{ id: "noaa-news", label: "NOAA News", kind: "news" }]);
    vi.stubEnv(env, "");
    expect(configuredWeatherFeeds()).toEqual([]);
    vi.stubEnv(env, JSON.stringify([sample]));
    expect(configuredWeatherFeeds()).toEqual([{ id: "local", label: "Local News", kind: "news" }]);
  });
  it("reads RSS and Atom without downloading images, applies query and sorts by date", async () => {
    vi.stubEnv(env, JSON.stringify([sample, other]));
    const fetcher = vi.fn((url: URL | RequestInfo) =>
      Promise.resolve(String(url).includes("atom") ? xml(atom, "application/atom+xml") : xml(rss)),
    );
    const result = await searchWeatherFeeds({ query: "Bend HAIL", limit: 5 }, fetcher);
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([sample.url, other.url]);
    expect(result).toEqual([
      {
        sourceId: "photos",
        sourceLabel: "Local Blog",
        kind: "site",
        url: "https://photos.example/hail",
        title: "Bend hail",
        snippet: "Trees and hail",
        publishedAt: "2026-11-26T01:02:00.000Z",
        photoCount: 1,
      },
      {
        sourceId: "local",
        sourceLabel: "Local News",
        kind: "news",
        url: "https://publisher.example/snow",
        title: "Snow & hail in Bend",
        snippet: "Fresh snow",
        publishedAt: "2026-11-25T00:00:00.000Z",
        photoCount: 1,
      },
    ]);
    expect(await searchWeatherFeeds({ query: "Bend", limit: 1, sourceId: "local" }, fetcher)).toHaveLength(1);
    expect(await searchWeatherFeeds({ query: "", limit: 5, sourceId: "https://evil.example/" }, fetcher)).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it.each([
    "https://10.0.0.1/rss",
    "https://[::1]/",
    "https://user@public.example/",
    "http://public.example/",
    "https://public.example:8080/",
  ])("never fetches disallowed endpoint %s", async (url) => {
    vi.stubEnv(env, JSON.stringify([{ ...sample, url }]));
    const fetcher = vi.fn();
    expect(await searchWeatherFeeds({ query: "", limit: 4 }, fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    '<!DOCTYPE rss [<!ENTITY private SYSTEM "file:///etc/passwd">]><rss/>',
    "<rss><channel></rss>",
    "<rss><channel></channel></rss><rss/>",
    "<div>not a feed</div>",
  ])("discards a malformed or disallowed response", async (body) => {
    vi.stubEnv(env, JSON.stringify([sample]));
    expect(
      await searchWeatherFeeds(
        { query: "snow", limit: 5 },
        vi.fn(async () => xml(body)),
      ),
    ).toEqual([]);
  });
  it("refuses unsafe report links, redirects and oversize responses", async () => {
    vi.stubEnv(env, JSON.stringify([sample]));
    const unsafe = rss.replace("https://publisher.example/snow#photo", "javascript:alert(1)");
    expect(
      await searchWeatherFeeds(
        { query: "snow", limit: 4 },
        vi.fn(async () => xml(unsafe)),
      ),
    ).toEqual([]);
    const redirect = vi.fn(async () => Response.redirect("https://elsewhere.example/", 302));
    expect(await searchWeatherFeeds({ query: "", limit: 4 }, redirect)).toEqual([]);
    expect(redirect).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error" }));
    expect(
      await searchWeatherFeeds(
        { query: "", limit: 4 },
        vi.fn(async () => xml(" ".repeat(600000))),
      ),
    ).toEqual([]);
  });
});
