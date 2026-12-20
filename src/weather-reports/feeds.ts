import { getArchivedProviderResponse, providerDatabase, saveProviderResponse } from "../weather/provider-archive.js";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { record } from "../weather/model.js";
import { isPublicAddress, snapshotUrl } from "../webcams/source.js";
import type { PublicWeatherReport } from "./types.js";

type PublicFeed = { id: string; label: string; kind: "news" | "site" };
type Feed = PublicFeed & { url: URL };
const maxBytes = 512 * 1024;
const timeoutMs = 5000;

function feeds(): Feed[] {
  const raw =
    process.env.REGARDLESS_PUBLIC_WEATHER_FEEDS ??
    '[{"id":"noaa-news","label":"NOAA News","kind":"news","url":"https://www.noaa.gov/rss.xml"}]';
  if (!raw || raw.length > 12_000) return [];
  try {
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values) || values.length > 6) return [];
    const result: Feed[] = [];
    for (const value of values) {
      const { id, label, kind, url } = record(value);
      if (
        typeof id !== "string" ||
        !/^[a-z][a-z0-9-]{0,39}$/.test(id) ||
        ["bluesky", "commons"].includes(id) ||
        result.some((row) => row.id === id) ||
        typeof label !== "string" ||
        !label.trim() ||
        label.length > 80 ||
        /[\p{Cc}\p{Cf}<>]/u.test(label) ||
        (kind !== "news" && kind !== "site") ||
        typeof url !== "string"
      )
        return [];
      result.push({ id, label: label.trim(), kind, url: snapshotUrl(url) });
    }
    return result;
  } catch {
    return [];
  }
}

export function configuredWeatherFeeds(): readonly PublicFeed[] {
  return feeds().map(({ id, label, kind }) => ({ id, label, kind }));
}

const accept = "application/rss+xml, application/atom+xml, application/xml, text/xml";
const validType = (value: string | null | undefined) => !!value && accept.split(", ").includes(value.split(";")[0]!.trim().toLowerCase());

async function pinnedBody(url: URL): Promise<string> {
  const db = providerDatabase();
  const cached = await getArchivedProviderResponse(db, url);
  if (cached) return new TextDecoder("utf-8", { fatal: true }).decode(cached.body);
  const signal = AbortSignal.timeout(timeoutMs);
  const addresses = await new Promise<Awaited<ReturnType<typeof resolveA>>>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const abort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", abort, { once: true });
    void resolveA(url.hostname)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
  const first = addresses[0]?.address;
  if (signal.aborted || !first || addresses.some((row) => !isPublicAddress(row.address))) throw new Error("Public IPv4 required");
  const downloaded = await new Promise<{ body: Buffer; contentType: string | null }>((resolve, reject) => {
    const req = request(
      {
        hostname: first,
        servername: url.hostname,
        port: 443,
        agent: false,
        signal,
        path: url.pathname + url.search,
        headers: {
          Host: url.hostname,
          Accept: accept,
          "Accept-Encoding": "identity",
          "User-Agent": "Regardless-WeatherFeeds/1.0 (+https://github.com/modularizer/regardless)",
        },
      },
      (response) => {
        if (
          response.statusCode !== 200 ||
          !validType(response.headers["content-type"]) ||
          (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") ||
          Number(response.headers["content-length"]) > maxBytes
        ) {
          reject(new Error("Expected a direct XML feed response"));
          response.destroy();
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) response.destroy(new Error("Oversize feed"));
          else chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve({ body: Buffer.concat(chunks), contentType: response.headers["content-type"] ?? null });
          } catch (error) {
            reject(error instanceof Error ? error : new Error("Unreadable feed", { cause: error }));
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
  const now = Date.now();
  const receipt = await saveProviderResponse(db, url, {
    ...downloaded,
    status: 200,
    retrievedAt: new Date(now).toISOString(),
    expires: now + 60_000,
  });
  return new TextDecoder("utf-8", { fatal: true }).decode(receipt.body);
}
const resolveA = (hostname: string) => lookup(hostname, { family: 4, all: true });

/** Trusted transport override for tests only; production uses DNS-pinned HTTPS above. */
async function injectedBody(url: URL, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { Accept: accept } });
  if (
    response.status !== 200 ||
    response.redirected ||
    !validType(response.headers.get("content-type")) ||
    Number(response.headers.get("content-length")) > maxBytes ||
    !response.body
  ) {
    await response.body?.cancel();
    throw new Error("Expected a direct XML feed response");
  }
  let size = 0;
  const body = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    let result = "";
    for (;;) {
      const { done, value } = await body.read();
      if (done) return result + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Oversize feed");
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    await body.cancel();
  }
}

type XmlNode = { name: string; attributes: Record<string, string>; children: XmlNode[]; parts: (string | XmlNode)[] };
const escapeMap: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function entities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity: string, token: string) => {
    if (token[0] !== "#") return Object.hasOwn(escapeMap, token) ? escapeMap[token]! : entity;
    const code = token[1]?.toLowerCase() === "x" ? Number.parseInt(token.slice(2), 16) : Number(token.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}
const tokenPattern =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml\s[^?]*\?>|<\/?[A-Za-z_][\w.:-]*(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+/gy;
function parseXml(input: string): XmlNode {
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  let at = 0;
  let nodes = 0;
  const tokens = new RegExp(tokenPattern.source, tokenPattern.flags);
  while (at < input.length) {
    const match = tokens.exec(input);
    if (!match) throw new Error("Unsupported or malformed XML");
    const token = match[0];
    const position = at;
    at = tokens.lastIndex;
    if (token.startsWith("<!--")) continue;
    if (token.startsWith("<?xml")) {
      if (position > 1 || root) throw new Error("Unexpected XML declaration");
      continue;
    }
    const parent = stack.at(-1);
    if (token.startsWith("<![CDATA[")) {
      if (!parent) throw new Error("CDATA outside feed");
      parent.parts.push(token.slice(9, -3));
    } else if (token.startsWith("</")) {
      if (!parent || token.slice(2, -1).trim() !== parent.name) throw new Error("Unexpected closing tag");
      stack.pop();
    } else if (token.startsWith("<")) {
      const name = /^<([\w.:-]+)/.exec(token)![1]!;
      const attributes = Object.create(null) as Record<string, string>;
      for (const attr of token.slice(name.length + 1).matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (Object.hasOwn(attributes, attr[1]!)) throw new Error("Duplicate XML attribute");
        attributes[attr[1]!] = entities(attr[2] ?? attr[3] ?? "");
      }
      if (++nodes > 10_000 || stack.length >= 32 || (!parent && root)) throw new Error("Oversize or malformed feed");
      const node: XmlNode = { name, attributes, children: [], parts: [] };
      if (parent) {
        parent.children.push(node);
        parent.parts.push(node);
      } else root = node;
      if (!token.endsWith("/>")) stack.push(node);
    } else if (parent) parent.parts.push(entities(token));
    else if (token.trim()) throw new Error("Text outside feed");
  }
  if (!root || stack.length) throw new Error("Incomplete XML feed");
  return root;
}
const local = (node: XmlNode) => node.name.split(":").at(-1)!.toLowerCase();
const textOf = (node: XmlNode): string =>
  node.parts
    .map((part) => (typeof part === "string" ? part : local(part) === "script" || local(part) === "style" ? "" : " " + textOf(part) + " "))
    .join("");
function plain(text: string, max: number): string {
  return entities(text)
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
const pick = (node: XmlNode, names: string[]) => names.map((name) => node.children.find((child) => local(child) === name)).find(Boolean);
function linkOf(input: string, base: URL): string | undefined {
  try {
    const url = new URL(input.trim(), base);
    url.hash = "";
    return snapshotUrl(url.href).href;
  } catch {
    return;
  }
}
function reports(body: string, feed: Feed): PublicWeatherReport[] {
  const root = parseXml(body);
  const atom = local(root) === "feed";
  const channel = atom ? root : local(root) === "rss" ? pick(root, ["channel"]) : undefined;
  if (!channel) return [];
  return channel.children
    .filter((row) => local(row) === (atom ? "entry" : "item"))
    .flatMap((row) => {
      const title = pick(row, ["title"]);
      const snippet = pick(row, atom ? ["summary", "content"] : ["description", "encoded"]);
      const date = pick(row, atom ? ["published", "updated"] : ["pubdate", "date"]);
      const link = row.children.find(
        (node) =>
          local(node) === "link" && (!atom || ((!node.attributes.rel || node.attributes.rel === "alternate") && node.attributes.href)),
      );
      const rawLink = link && (atom ? link.attributes.href : textOf(link));
      const url = rawLink ? linkOf(rawLink, feed.url) : undefined;
      const headline = title && plain(textOf(title), 180);
      if (!headline || !url) return [];
      const time = date ? Date.parse(textOf(date).slice(0, 80)) : NaN;
      const photoCount = row.children.filter((node) => {
        const mime = node.attributes.type?.toLowerCase();
        return (
          (node.name === "media:thumbnail" ||
            (node.name === "media:content" && (node.attributes.medium === "image" || mime?.startsWith("image/"))) ||
            (local(node) === (atom ? "link" : "enclosure") &&
              (!atom || node.attributes.rel === "enclosure") &&
              mime?.startsWith("image/"))) &&
          linkOf(node.attributes.url || node.attributes.href || "", feed.url) &&
          (node.attributes.url || node.attributes.href)
        );
      }).length;
      return [
        {
          sourceId: feed.id,
          sourceLabel: feed.label,
          kind: feed.kind,
          url,
          title: headline,
          snippet: snippet ? plain(textOf(snippet), 220) : "",
          publishedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
          photoCount: Math.min(photoCount, 20),
        },
      ];
    });
}

export async function searchWeatherFeeds(
  input: { query: string; limit: number; sourceId?: string },
  fetchImpl?: typeof fetch,
): Promise<PublicWeatherReport[]> {
  const terms =
    input.query
      .slice(0, 240)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.slice(0, 12) ?? [];
  const limit = Math.min(30, Math.max(0, Math.floor(input.limit)));
  if (!limit || !Number.isFinite(limit)) return [];
  const selected = feeds().filter((feed) => !input.sourceId || feed.id === input.sourceId);
  const results = await Promise.all(
    selected.map(async (feed) => {
      try {
        return reports(await (fetchImpl ? injectedBody(feed.url, fetchImpl) : pinnedBody(feed.url)), feed);
      } catch (error) {
        if (input.sourceId) throw error;
        return [];
      }
    }),
  );
  const seen = new Set<string>();
  return results
    .flat()
    .filter((row) => {
      const words = new Set(`${row.title} ${row.snippet}`.toLowerCase().match(/[\p{L}\p{N}]+/gu));
      if (seen.has(row.url) || !terms.every((term) => words.has(term))) return false;
      seen.add(row.url);
      return true;
    })
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
    .slice(0, limit);
}
