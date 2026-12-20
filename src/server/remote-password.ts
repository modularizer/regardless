import { createHmac, randomBytes } from "node:crypto";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { isIPv4 } from "node:net";
import { adminPasswordConfigured, verifyAdminPassword } from "./admin-password.js";

function loopback(value: string | undefined): boolean {
  if (value === "::1") return true;
  const ipv4 = value?.replace(/^::ffff:/i, "");
  return !!ipv4 && isIPv4(ipv4) && ipv4.startsWith("127.");
}

/** Forwarded headers can remove trust, never confer it. Require a local peer AND a local Host. */
export function directLoopbackPeer(req: Pick<IncomingMessage, "socket" | "headers">): boolean {
  if (!loopback(req.socket.remoteAddress)) return false;
  if (
    ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "cf-connecting-ip", "true-client-ip"].some(
      (name) => req.headers[name] !== undefined,
    )
  )
    return false;
  const host = req.headers.host || "";
  const standalone = /^(localhost|\[::1\]|127\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$/i.exec(host)?.[1]?.toLowerCase();
  return standalone === "localhost" || standalone === "[::1]" || loopback(standalone);
}

export function presentedRemotePassword(headers: IncomingMessage["headers"]): string | undefined {
  const header = headers["x-regardless-password"];
  if (typeof header === "string") return header;
  if (header !== undefined) return undefined;
  const basic = /^Basic ([a-z0-9+/]{1,800}={0,2})$/i.exec(headers.authorization ?? "")?.[1];
  if (!basic) return undefined;
  const decoded = Buffer.from(basic, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  return separator < 0 ? undefined : decoded.slice(separator + 1);
}

const cacheKey = randomBytes(32);
let verified: { key: string; until: number } | undefined;
let pending: { key: string; result: Promise<boolean> } | undefined;
/** Cache/coalesce only successful passwords so parallel asset/API requests don't repeat scrypt. */
export async function allowedRemotePassword(headers: IncomingMessage["headers"], env = process.env): Promise<boolean> {
  if (!adminPasswordConfigured(env)) return false;
  const password = presentedRemotePassword(headers);
  if (!password || password.length < 12 || Buffer.byteLength(password) > 512) return false;
  const key = createHmac("sha256", cacheKey)
    .update(env.REGARDLESS_ADMIN_PASSWORD_HASH ?? "")
    .update("\0")
    .update(password)
    .digest("hex");
  if (verified?.key === key && verified.until > Date.now()) return true;
  if (pending) return pending.key === key ? pending.result : false;
  const result = verifyAdminPassword(password, env)
    .then((ok) => {
      if (ok) verified = { key, until: Date.now() + 60_000 };
      return ok;
    })
    .finally(() => {
      pending = undefined;
    });
  pending = { key, result };
  return result;
}

// Sync routes have their own bearer token and exact origin check; tunnel clients pair there with OTP.
const syncRoute =
  /^\/(?:api\/(?:weather-archive-sync|personal-log-sync|wardrobe-sync|trail-sync|webcam-sync|sync\/v1\/(?:raster|home-layout|custom-reports|checkins)))(?:\?|$)/;
export function requirePasswordOutsideLoopback(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (directLoopbackPeer(req) || syncRoute.test(req.url ?? "")) {
    next();
    return;
  }
  void allowedRemotePassword(req.headers)
    .then((ok) => {
      if (res.destroyed) return;
      if (ok) {
        next();
        return;
      }
      const configured = adminPasswordConfigured();
      res.writeHead(configured ? 401 : 403, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
        ...(configured ? { "WWW-Authenticate": 'Basic realm="Regardless", charset="UTF-8"' } : {}),
      });
      res.end(
        JSON.stringify({
          error: configured
            ? "Enter your Regardless admin password."
            : "Set a Regardless admin password on the host before connecting remotely.",
        }),
      );
    })
    .catch(() => {
      if (!res.destroyed) {
        res.writeHead(503, { "Cache-Control": "no-store" });
        res.end();
      }
    });
}
