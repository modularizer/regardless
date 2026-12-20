/** Pull an operator-authorized normalized feed. Browser requests get source IDs, never arbitrary URLs. */
import { lookup } from "node:dns/promises";
import { open } from "node:fs/promises";
import { request } from "node:https";
import type { Database } from "../storage/database.js";
import { isPublicAddress, snapshotUrl } from "../webcams/source.js";
import { saveGroomingFeed } from "./grooming-feed.js";

const configLimit = 32768,
  bodyLimit = 1_500_000;
export class GroomingConnectorError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export interface GroomingSourceConfig {
  id: string;
  label: string;
  area: string;
  feedUrl: URL;
  publicUrl?: string;
  tokenEnv?: string;
}
function label(input: unknown, max: number) {
  if (typeof input !== "string" || !input.trim() || input.length > max || /[\u0000-\u001f\u007f]/u.test(input))
    throw new GroomingConnectorError("A grooming feed name or area is invalid.");
  return input.trim();
}
function privateUrl(input: unknown) {
  if (typeof input !== "string") throw new GroomingConnectorError("A grooming feed needs a direct public HTTPS JSON URL.");
  try {
    const url = snapshotUrl(input);
    if (/(?:^|\.)nordic-pulse\.com$/i.test(url.hostname)) {
      throw new GroomingConnectorError("Nordic Pulse needs separate approval and an authorized adapter. Use the official report link.");
    }
    return url;
  } catch (error) {
    if (error instanceof GroomingConnectorError) throw error;
    throw new GroomingConnectorError("A grooming feed needs a direct public HTTPS JSON URL on port 443, without embedded credentials.");
  }
}
export function groomingConfigs(raw: unknown): GroomingSourceConfig[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new GroomingConnectorError("Configure up to twelve grooming feeds.");
  const ids = new Set<string>();
  return raw.map((input: unknown) => {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((k) => !["id", "label", "area", "publicUrl", "feedUrl", "permissionConfirmed", "tokenEnv"].includes(k))
    )
      throw new GroomingConnectorError("Unknown grooming feed configuration fields.");
    const {
      id,
      label: name,
      area,
      feedUrl,
      publicUrl,
      permissionConfirmed,
      tokenEnv,
    }: Record<string, unknown> = Object.fromEntries(Object.entries(input));
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || ids.has(id))
      throw new GroomingConnectorError("Each grooming feed needs a unique lowercase ID.");
    if (permissionConfirmed !== true)
      throw new GroomingConnectorError("Confirm the provider permits collection and archiving before enabling the feed.");
    if (tokenEnv !== undefined && (typeof tokenEnv !== "string" || !/^REGARDLESS_GROOMING_TOKEN_[A-Z0-9_]{1,40}$/.test(tokenEnv)))
      throw new GroomingConnectorError("Use a separate REGARDLESS_GROOMING_TOKEN_ environment variable.");
    let link: string | undefined;
    if (publicUrl !== undefined) {
      if (typeof publicUrl !== "string") throw new GroomingConnectorError("Use a public HTTPS attribution link.");
      try {
        const publicLink = snapshotUrl(publicUrl);
        if (publicLink.search) throw new Error("URL query");
        link = publicLink.href;
      } catch {
        throw new GroomingConnectorError("Use a public HTTPS attribution link.");
      }
    }
    ids.add(id);
    return {
      id,
      label: label(name, 80),
      area: label(area, 80),
      feedUrl: privateUrl(feedUrl),
      ...(link ? { publicUrl: link } : {}),
      ...(tokenEnv ? { tokenEnv } : {}),
    };
  });
}
export async function configuredGroomingSources(path = process.env.REGARDLESS_GROOMING_FEEDS_PATH): Promise<GroomingSourceConfig[]> {
  if (!path) return [];
  const file = await open(path, "r");
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > configLimit) throw new GroomingConnectorError("Choose a regular config file up to 32 KiB.");
    const bytes = Buffer.alloc(configLimit + 1);
    let end = 0;
    while (end < bytes.length) {
      const { bytesRead } = await file.read(bytes, end, bytes.length - end, end);
      if (!bytesRead) break;
      end += bytesRead;
    }
    if (end > configLimit) throw new GroomingConnectorError("The grooming config exceeds 32 KiB.");
    let raw: unknown;
    try {
      raw = JSON.parse(bytes.toString("utf8", 0, end));
    } catch {
      throw new GroomingConnectorError("The grooming config is not valid JSON.");
    }
    return groomingConfigs(raw);
  } finally {
    await file.close();
  }
}
export function publicGroomingSource({ id, label, area, publicUrl }: GroomingSourceConfig) {
  return { id, label, area, ...(publicUrl ? { publicUrl } : {}) };
}

type SourceRead = (source: GroomingSourceConfig) => Promise<{ body: string; retrievedAt: string }>;
export async function readGroomingSource(source: GroomingSourceConfig): ReturnType<SourceRead> {
  const endpoint = source.feedUrl;
  const answers = await lookup(endpoint.hostname, { family: 4, all: true });
  const address = answers[0]?.address;
  if (!address || answers.some((entry) => !isPublicAddress(entry.address)))
    throw new GroomingConnectorError("Grooming feed must resolve to public IPv4.", 502);
  const token = source.tokenEnv ? process.env[source.tokenEnv] : undefined;
  if (source.tokenEnv && (!token || token.length > 4096 || !/^[-A-Za-z0-9._~+/=]+$/.test(token)))
    throw new GroomingConnectorError("The configured grooming token is missing or invalid.", 503);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: address,
        servername: endpoint.hostname,
        port: 443,
        path: endpoint.pathname + endpoint.search,
        method: "GET",
        agent: false,
        signal: AbortSignal.timeout(12000),
        headers: {
          Host: endpoint.hostname,
          Accept: "application/json",
          "Accept-Encoding": "identity",
          "User-Agent": "Regardless-Grooming/1.0",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
      },
      (response) => {
        const type = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        const encoding = response.headers["content-encoding"];
        if (
          response.statusCode !== 200 ||
          !(type === "application/json" || type?.endsWith("+json")) ||
          (encoding && encoding !== "identity") ||
          Number(response.headers["content-length"]) > bodyLimit
        ) {
          response.destroy();
          reject(new GroomingConnectorError("The provider did not return a direct, usable JSON feed.", 502));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("error", () => reject(new GroomingConnectorError("The grooming feed could not be read.", 502)));
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > bodyLimit) response.destroy(new Error("The grooming feed exceeds the size limit."));
          else chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve({
              body: new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
              retrievedAt: new Date().toISOString(),
            });
          } catch {
            reject(new GroomingConnectorError("Expected valid UTF-8 JSON.", 502));
          }
        });
      },
    );
    req.on("error", () => reject(new GroomingConnectorError("The grooming feed could not be reached.", 502)));
    req.end();
  });
}
const active = new Set<string>();
const recent = new Map<string, number>();
export async function syncGroomingSource(db: Database, id: unknown, read: SourceRead = readGroomingSource) {
  const source = (await configuredGroomingSources()).find((source) => source.id === id);
  if (!source) throw new GroomingConnectorError("Choose an approved feed configured by the archive owner.", 404);
  if (active.has(source.id) || (recent.get(source.id) ?? 0) > Date.now() - 60_000)
    throw new GroomingConnectorError("This source was checked just now. Wait a minute before checking again.", 429);
  const now = Date.now();
  for (const [key, timestamp] of recent) if (timestamp < now - 60_000) recent.delete(key);
  if (active.size >= 3 || recent.size >= 24) throw new GroomingConnectorError("Grooming requests are busy. Try again shortly.", 429);
  active.add(source.id);
  recent.set(source.id, now);
  try {
    const { body, retrievedAt } = await read(source);
    return await saveGroomingFeed(db, publicGroomingSource(source), body, retrievedAt);
  } finally {
    active.delete(source.id);
  }
}
