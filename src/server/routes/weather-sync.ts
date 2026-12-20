/** Opt-in archive transfer endpoint with its own origin and bearer credential. */
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { decodeReceipt, encodeReceipt, isReceiptId, weatherSyncRoute, type SyncMode } from "../../sync/archive-sync.js";
import { PostgresHomeLayoutSync } from "../../sync/postgres-home-layout.js";
import { homeLayoutSyncRoute, homeLayoutWireLimit } from "../../sync/home-layout.js";
import { PostgresWeatherSync } from "../../sync/postgres-sync.js";
import { PostgresReportCheckinSync } from "../../sync/postgres-reports.js";
import { reportSyncRoute, checkinSyncRoute, reportCheckinWireLimit } from "../../sync/reports.js";
import { PostgresRasterSync } from "../../sync/postgres-raster.js";
import { rasterArchiveOwner, rasterSyncRoute, rasterWireLimit } from "../../sync/raster.js";
import { PostgresWebcamSync } from "../../sync/postgres-webcam.js";
import { webcamArchiveOwner, webcamSyncRoute, webcamWireLimit } from "../../sync/webcam.js";
import { PostgresTrailSync } from "../../sync/postgres-trails.js";
import { trailSyncRoute, trailWireLimit } from "../../sync/trails.js";
import { PostgresWardrobeSync } from "../../sync/postgres-wardrobe.js";
import { wardrobeSyncRoute, wardrobeWireLimit } from "../../sync/wardrobe.js";
import { PostgresPersonalLogSync } from "../../sync/postgres-personal-log.js";
import { decodePersonalLog, encodePersonalLog, personalLogSyncRoute, personalLogWireLimit } from "../../sync/personal-log.js";
import { isProfileId } from "../../storage/household-domain.js";
import { providerDatabase } from "../../weather/provider-archive.js";
import type { HttpApp } from "../http-types.js";
import { tunnelInviteAllows } from "../tunnel-pairing.js";

const limit = 5_610_000;
const digest = (value: string) => createHash("sha256").update(value, "ascii").digest();
function secureOrigin(value: string) {
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json;charset=utf-8");
  res.end(JSON.stringify(value));
}
async function readBody(req: IncomingMessage, byteLimit: number): Promise<unknown> {
  // Only this route reads octet-stream; the existing JSON middleware remains unchanged.
  const contentLength = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(contentLength) || contentLength < 2 || contentLength > byteLimit) throw new Error("Invalid payload length");
  const bytes: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const b: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += b.length;
    if (length > contentLength) throw new Error("Invalid payload length");
    bytes.push(b);
  }
  if (length !== contentLength) throw new Error("Incomplete payload");
  return JSON.parse(Buffer.concat(bytes).toString("utf8"));
}
function mountSync(
  app: HttpApp,
  route: string,
  origin: string,
  secretHash: string,
  mode: SyncMode | undefined,
  open: () => {
    reader: { list(after: string | null): Promise<unknown>; read(id: string): Promise<unknown> };
    accept(input: unknown): Promise<string>;
  },
  byteLimit: number,
  pairedBrowser?: string,
  pairMarker?: string,
) {
  if (
    !secureOrigin(origin) ||
    !/^[a-f0-9]{64}$/.test(secretHash) ||
    !mode ||
    mode === "off" ||
    !["upload", "download", "both"].includes(mode)
  )
    return;
  const expected = Buffer.from(secretHash, "hex");
  const canUp = mode === "both" || mode === "upload";
  const canDown = mode === "both" || mode === "download";
  let inFlight = 0;
  app.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || !req.url.startsWith("/")) return next();
    const url = new URL(req.url, "http://sync.local");
    if (url.pathname !== route) return next();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Origin");
    const sameOriginGet =
      req.method === "GET" &&
      !req.headers.origin &&
      req.headers["sec-fetch-site"] === "same-origin" &&
      req.headers.host === new URL(origin).host;
    if (req.headers.origin !== origin && !sameOriginGet) return json(res, 403, { error: "This browser origin is not allowed to sync." });
    res.setHeader("Access-Control-Allow-Origin", origin);
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
      return res.end();
    }
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
    if (!token || (!timingSafeEqual(digest(token), expected) && !tunnelInviteAllows(token, route)))
      return json(res, 401, { error: "Invalid sync token." });
    if (pairedBrowser !== undefined && url.searchParams.get("profile") !== pairedBrowser)
      return json(res, 403, { error: "This token is paired with a different browser profile." });
    if (pairedBrowser !== undefined && req.method === "GET" && url.searchParams.get("check") === "1")
      return json(res, 200, { profile: pairedBrowser, upload: canUp, download: canDown, ...(pairMarker ? { pair: pairMarker } : {}) });
    if ((req.method !== "GET" || !canDown) && (req.method !== "POST" || !canUp))
      return json(res, 405, { error: "That transfer direction is not enabled on the host." });
    if (inFlight >= 4) return json(res, 429, { error: "Sync is busy. Try again shortly." });
    inFlight++;
    try {
      const archive = open();
      if (req.method === "GET") {
        const after = url.searchParams.get("after"),
          id = url.searchParams.get("id");
        if ((after !== null && !isReceiptId(after)) || (id !== null && !isReceiptId(id)) || (after && id))
          return json(res, 400, { error: "Invalid archive cursor." });
        if (!id) return json(res, 200, await archive.reader.list(after));
        const record = await archive.reader.read(id);
        return record ? json(res, 200, record) : json(res, 404, { error: "Capture not found." });
      }
      if (req.headers["content-type"] !== "application/octet-stream") return json(res, 415, { error: "Expected an archive transfer." });
      let body: unknown;
      try {
        body = await readBody(req, byteLimit);
      } catch {
        return json(res, 400, { error: "Invalid archive capture." });
      }
      const result = await archive.accept(body);
      if (result === "invalid") return json(res, 400, { error: "Invalid archive capture." });
      return json(res, 200, { result });
    } catch {
      return json(res, 503, { error: "The server archive could not complete sync." });
    } finally {
      inFlight--;
    }
  });
}

export function mountWeatherSync(app: HttpApp, env = process.env) {
  const weatherHash = env.REGARDLESS_SYNC_TOKEN_SHA256?.trim() ?? "";
  mountSync(
    app,
    weatherSyncRoute,
    env.REGARDLESS_SYNC_ORIGIN?.trim() ?? "",
    weatherHash,
    env.REGARDLESS_SYNC_MODE as SyncMode | undefined,
    () => {
      const reader = new PostgresWeatherSync(providerDatabase(), false);
      return {
        reader: {
          list: (after) => reader.list(after),
          read: async (id) => {
            const row = await reader.read(id);
            return row ? encodeReceipt(row) : null;
          },
        },
        accept: async (raw) => {
          let row;
          try {
            row = await decodeReceipt(raw);
          } catch {
            return "invalid";
          }
          return new PostgresWeatherSync(providerDatabase(), true).accept(row);
        },
      };
    },
    limit,
  );

  // Never grant private data access to an existing weather-only token or infer an identity.
  const privateHash = env.REGARDLESS_PERSONAL_SYNC_TOKEN_SHA256?.trim() ?? "";
  const owner = env.REGARDLESS_PERSONAL_SYNC_HOST_PROFILE?.trim();
  const browser = env.REGARDLESS_PERSONAL_SYNC_BROWSER_PROFILE?.trim();
  if (privateHash === weatherHash || !isProfileId(owner) || !isProfileId(browser)) return;
  mountSync(
    app,
    personalLogSyncRoute,
    env.REGARDLESS_PERSONAL_SYNC_ORIGIN?.trim() ?? "",
    privateHash,
    env.REGARDLESS_PERSONAL_SYNC_MODE as SyncMode | undefined,
    () => {
      const archive = new PostgresPersonalLogSync(providerDatabase(), owner);
      return {
        reader: {
          list: (after) => archive.list(after),
          read: async (id) => {
            const row = await archive.read(id);
            return row ? encodePersonalLog(row) : null;
          },
        },
        accept: async (raw) => {
          let row;
          try {
            row = decodePersonalLog(raw);
          } catch {
            return "invalid";
          }
          return archive.accept(row);
        },
      };
    },
    personalLogWireLimit,
    browser,
  );
  mountSync(
    app,
    wardrobeSyncRoute,
    env.REGARDLESS_PERSONAL_SYNC_ORIGIN?.trim() ?? "",
    privateHash,
    env.REGARDLESS_PERSONAL_SYNC_MODE as SyncMode | undefined,
    () => new PostgresWardrobeSync(providerDatabase(), owner),
    wardrobeWireLimit,
    browser,
  );
  mountSync(
    app,
    trailSyncRoute,
    env.REGARDLESS_PERSONAL_SYNC_ORIGIN?.trim() ?? "",
    privateHash,
    env.REGARDLESS_PERSONAL_SYNC_MODE as SyncMode | undefined,
    () => new PostgresTrailSync(providerDatabase(), owner),
    trailWireLimit,
    browser,
  );
  const privateOrigin = env.REGARDLESS_PERSONAL_SYNC_ORIGIN?.trim() ?? "";
  const mode = env.REGARDLESS_PERSONAL_SYNC_MODE as SyncMode | undefined;
  mountSync(
    app,
    reportSyncRoute,
    privateOrigin,
    privateHash,
    mode,
    () => new PostgresReportCheckinSync(providerDatabase(), owner, "report"),
    reportCheckinWireLimit,
    browser,
  );
  mountSync(
    app,
    checkinSyncRoute,
    privateOrigin,
    privateHash,
    mode,
    () => new PostgresReportCheckinSync(providerDatabase(), owner, "checkin"),
    reportCheckinWireLimit,
    browser,
  );
  if (env.REGARDLESS_HOME_LAYOUT_SYNC === "1") {
    const layoutPair = digest(JSON.stringify(["home-layout:v1", privateHash, owner, browser])).toString("hex");
    mountSync(
      app,
      homeLayoutSyncRoute,
      privateOrigin,
      privateHash,
      mode,
      () => new PostgresHomeLayoutSync(providerDatabase(), owner),
      homeLayoutWireLimit,
      browser,
      layoutPair,
    );
  }
  if (env.REGARDLESS_RASTER_SYNC === "1" && owner === rasterArchiveOwner && browser === rasterArchiveOwner)
    mountSync(
      app,
      rasterSyncRoute,
      privateOrigin,
      privateHash,
      mode,
      () => new PostgresRasterSync(providerDatabase()),
      rasterWireLimit,
      browser,
    );
  if (env.REGARDLESS_WEBCAM_SYNC === "1" && owner === webcamArchiveOwner && browser === webcamArchiveOwner)
    mountSync(
      app,
      webcamSyncRoute,
      privateOrigin,
      privateHash,
      mode,
      () => new PostgresWebcamSync(providerDatabase()),
      webcamWireLimit,
      browser,
    );
}
