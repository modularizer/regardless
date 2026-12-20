# Public weather reports and photos

Ask **“Find weather reports: hail Denver”**, **“Find weather photos: frost Minnesota”**, or **“Find weather news: flooding”**. Search is on demand, and the only location passed to discovery is what you type or say in the query. Open the original before treating a timestamp, location, or caption as fact. An upload or publication time is not necessarily when it happened.

| Source | What Regardless obtains |
| --- | --- |
| Bluesky public AppView | A short weather excerpt, canonical post link and attached-photo count. No login or private feed. |
| Wikimedia Commons | Image-file links and eligible open-license thumbnails with creator credit. **Show photo** loads the thumbnail directly from Commons. |
| [NOAA News](https://www.noaa.gov/rss-feeds) and approved RSS/Atom publishers | Titles, short syndication excerpts, publication times, and count of directly declared photo attachments. Open the original for the article or images. |

The server never follows article links, downloads other publishers' images, tries to open paywalled material, or runs a general browser scraper. Support is limited to these interfaces; source providers can limit or remove public access. A source error is not evidence that nothing happened. Use only feeds whose terms allow your intended access. No whole articles or photo files are copied into the archive.

## Add a publisher

Set `REGARDLESS_PUBLIC_WEATHER_FEEDS` in the private server environment and restart. Example (replace the placeholder with an allowed **direct** feed):

```sh
REGARDLESS_PUBLIC_WEATHER_FEEDS='[{"id":"local-news","label":"Local News","kind":"news","url":"https://publisher.example/weather.xml"}]'
```

Choose `news` or `site`. Up to six feeds, unique IDs. The server validates public HTTPS and pins the public IP for feed fetching; redirects, private-network addresses, oversized responses, and XML declarations defining entities are rejected. A query matches words in titles or excerpts. NOAA News is the built-in feed. Setting the variable replaces that list; use `[]` to disable news feeds. To keep NOAA, include `{"id":"noaa-news","label":"NOAA News","kind":"news","url":"https://www.noaa.gov/rss.xml"}` in the list. No news webpages are scraped.

## Review and save

Apply `0001_initial.sql`. **Save link** on a card stores a profile-scoped, deduplicated reference. **“Show saved weather reports”** lists it later. This action never creates a verified observation, adds a value to a chart, or saves a remote image. The action requires an actual result from a recent local review. MCP searches are read-only.

## Agent tools

Use `list_public_weather_sources` with `{}` and `discover_public_weather` with e.g. `{"query":"hail Denver","photosOnly":true,"limit":9}`. The same names work on MCP or via the authenticated JSON `/agentTool`. Optional `kind` is `social`, `news`, or `site`; optional `sourceId` must come from the catalog. Cite the original result URL and label it unverified. Never interpret a matched post or photo as a verified measurement or alert.

Provider interfaces: [Bluesky search posts](https://docs.bsky.app/docs/api/app-bsky-feed-search-posts) and [MediaWiki Imageinfo](https://www.mediawiki.org/wiki/API:Imageinfo).
