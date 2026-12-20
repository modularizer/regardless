/** Public AppView fixtures: only canonical links and bounded weather excerpts leave the connector. */
import { afterEach, expect, it, vi } from "vitest";
import { searchBlueskyReports } from "./bluesky.js";

const uri = "at://did:plc:exampleweather/app.bsky.feed.post/3kp123";
const canonical = "https://bsky.app/profile/did:plc:exampleweather/post/3kp123";
const record = {
  createdAt: "2026-12-16T10:20:30-08:00",
  text: "Heavy snow, hail, and strong winds near the pass. @observer.bsky.social forecaster@example.com https://private.test/photo +1 555-123-4567. The road has been icy since early morning.",
};
const images = {
  $type: "app.bsky.embed.images#view",
  images: [{ thumb: "https://images.example/private", alt: "private alt", fullsize: "https://images.example/private-original" }],
};
afterEach(() => {
  vi.useRealTimers();
});

it("uses one authenticated-free official request and normalizes only bounded public post summaries", async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      cursor: "never fetch this",
      posts: [
        { uri, record, author: { displayName: "Private label", handle: "not-in-output.test" }, embed: images },
        { uri, record },
        {
          uri: uri.replace("3kp123", "3kp124"),
          record: { text: "Rain and wind at 44.0582, -121.3153 earlier this hour." },
          indexedAt: "2026-12-16T10:20:30Z",
          embed: { $type: "app.bsky.embed.recordWithMedia#view", media: images, record: { ...images } },
        },
        {
          uri: uri.replace("3kp123", "3kp125"),
          record: { text: "An unverified external card." },
          embed: { $type: "app.bsky.embed.external#view", external: { thumb: "never fetch" } },
        },
        { uri: "https://not-bsky.test/post", record },
        { uri: "at://did:plc:exampleweather/app.bsky.feed.post/../bad", record },
      ],
    }),
  );
  const reports = await searchBlueskyReports({ query: "winter storm & rain", limit: 100 }, transport);
  expect(transport).toHaveBeenCalledTimes(1);
  const [raw, options] = transport.mock.calls[0]!;
  const url = new URL(String(raw));
  expect(url.origin + url.pathname).toBe("https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts");
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: "winter storm & rain", sort: "latest", limit: "20" });
  expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", headers: { Accept: "application/json" } });
  expect(options?.signal).toBeInstanceOf(AbortSignal);
  expect(reports).toHaveLength(3);
  expect(reports[0]).toMatchObject({
    sourceId: "bluesky",
    sourceLabel: "Bluesky",
    kind: "social",
    url: canonical,
    title: "Bluesky photo post",
    publishedAt: "2026-12-16T18:20:30.000Z",
    photoCount: 1,
  });
  expect(reports[0]?.snippet).toContain("Heavy snow");
  expect(reports[0]!.snippet.length).toBeLessThanOrEqual(150);
  expect(reports[1]).toMatchObject({ publishedAt: null, photoCount: 1 });
  expect(reports[2]).toMatchObject({ publishedAt: null, photoCount: 0 });
  expect(JSON.stringify(reports)).not.toMatch(
    /Private label|not-in-output|observer|forecaster|image[s]?\.example|private\.test|555|44\.0582|121\.3153|thumb|fullsize/,
  );
});

it("does not send invalid inputs or retry auth refusal", async () => {
  const transport = vi.fn<typeof fetch>();
  await expect(searchBlueskyReports({ query: " ", limit: 1 }, transport)).rejects.toThrow("short Bluesky search");
  await expect(searchBlueskyReports({ query: "snow", limit: NaN }, transport)).rejects.toThrow("positive result limit");
  expect(transport).not.toHaveBeenCalled();
  transport.mockResolvedValue(Response.json({ error: "AuthRequired" }, { status: 403 }));
  await expect(searchBlueskyReports({ query: "snow", limit: 1 }, transport)).rejects.toThrow("did not allow unauthenticated");
  expect(transport).toHaveBeenCalledTimes(1);
});

it("rejects excessive streamed or declared response bodies instead of parsing them", async () => {
  const payload = { query: "hail", limit: 8 };
  await expect(
    searchBlueskyReports(payload, vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array(256_001)))),
  ).rejects.toThrow("size limit");
  await expect(
    searchBlueskyReports(
      payload,
      vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { headers: { "Content-Length": "1000000" } })),
    ),
  ).rejects.toThrow("size limit");
});

it("honors Retry-After without retrying early or substituting another endpoint", async () => {
  vi.useFakeTimers();
  const payload = { query: "hail", limit: 8 };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: "RateLimitExceeded" }, { status: 429, headers: { "Retry-After": "20" } }))
    .mockResolvedValueOnce(Response.json({ posts: [] }));
  await expect(searchBlueskyReports(payload, transport)).rejects.toThrow("rate limited");
  await expect(searchBlueskyReports(payload, transport)).rejects.toThrow("rate limited");
  expect(transport).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(20_000);
  await expect(searchBlueskyReports(payload, transport)).resolves.toEqual([]);
  expect(transport).toHaveBeenCalledTimes(2);
});
