/** Tunnel client pairing: requires a valid connection token plus a Google Authenticator TOTP. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { totpMatch } from "../../scripts/totp.mjs";
import type { HttpApp } from "./http-types.js";

type Request = IncomingMessage & { body?: unknown; socket: { remoteAddress?: string } };
type Invite = { hash: Buffer; access: "access" | "admin"; expiresAt: number; routes: Set<string> };
const invites = new Map<string, Invite>();
const usedSteps = new Map<string, number>();
const attempts = new Map<string, number[]>();
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = (value: string) => createHash("sha256").update(value, "ascii").digest();

export function tunnelServerOrigin(env: NodeJS.ProcessEnv = process.env) {
  const value = env.REGARDLESS_TUNNEL_HOSTNAME?.trim() ?? "";
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.origin !== value || !(url.protocol === "https:" || (url.protocol === "http:" && local))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function createTunnelInvite(access: "access" | "admin", ttlMs = 24 * 60 * 60 * 1000, routes = ["/api/weather-archive-sync"]) {
  const now = Date.now();
  for (const [hash, invite] of invites) if (invite.expiresAt <= now) invites.delete(hash);
  const token = randomBytes(32).toString("base64url");
  const hash = digest(token);
  invites.set(hash.toString("hex"), { hash, access, expiresAt: now + ttlMs, routes: new Set(routes) });
  return { token, expiresAt: new Date(now + ttlMs).toISOString() };
}

/** Dynamic OTP-issued or admin-issued invite tokens work only for their allowed sync route. */
export function tunnelInviteAllows(token: unknown, route: string): boolean {
  if (typeof token !== "string" || !tokenPattern.test(token)) return false;
  const invite = invites.get(digest(token).toString("hex"));
  if (!invite) return false;
  if (invite.expiresAt <= Date.now()) {
    invites.delete(digest(token).toString("hex"));
    return false;
  }
  return invite.access === "access" && invite.routes.has(route);
}

export function tunnelTokenValid(token: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof token !== "string" || !tokenPattern.test(token)) return false;
  const offered = digest(token);
  for (const [key, value] of Object.entries(env)) {
    if (!/^REGARDLESS_[A-Z0-9_]*_TOKEN_SHA256$/.test(key) || typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) continue;
    if (timingSafeEqual(offered, Buffer.from(value, "hex"))) return true;
  }
  const invite = invites.get(offered.toString("hex"));
  if (!invite) return false;
  if (invite.expiresAt <= Date.now()) {
    invites.delete(offered.toString("hex"));
    return false;
  }
  return true;
}

function allowedOrigin(origin: string, env: NodeJS.ProcessEnv) {
  if (/^https:\/\/[a-z0-9-]+\.github\.io$/i.test(origin)) return true;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin)) return true;
  const configured = [env.REGARDLESS_SYNC_ORIGIN, env.REGARDLESS_PERSONAL_SYNC_ORIGIN, ...(env.REGARDLESS_PAIR_ORIGINS ?? "").split(",")]
    .map((value) => value?.trim())
    .filter(Boolean);
  return configured.includes(origin);
}

function rateLimited(address: string, now = Date.now()) {
  const recent = (attempts.get(address) ?? []).filter((time) => time > now - 60_000);
  if (recent.length >= 10) {
    attempts.set(address, recent);
    return true;
  }
  recent.push(now);
  attempts.set(address, recent);
  return false;
}

/** Public pairing endpoint. Requires a valid sync/admin token AND a current TOTP code. */
export function mountTunnelPairing(app: HttpApp, env: NodeJS.ProcessEnv = process.env) {
  app.options("/tunnelPair", (req: Request, res: ServerResponse) => {
    const origin = req.headers.origin ?? "";
    if (!origin || !allowedOrigin(origin, env)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "300");
    res.statusCode = 204;
    res.end();
  });
  app.post("/tunnelPair", (req: Request, res: ServerResponse) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Origin");
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigin(origin, env)) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "This browser origin is not allowed to pair." }));
      return;
    }
    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    const address = req.socket.remoteAddress ?? "unknown";
    if (rateLimited(address)) {
      res.statusCode = 429;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Too many pairing attempts. Wait a minute." }));
      return;
    }
    const secret = env.REGARDLESS_TUNNEL_TOTP_SECRET?.trim() ?? "";
    if (!secret) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "OTP pairing is not configured on this server." }));
      return;
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Send a JSON pairing request." }));
      return;
    }
    const { token, otp } = body as { token?: unknown; otp?: unknown };
    const hasToken = typeof token === "string" && token.length > 0;
    if (hasToken && !tunnelTokenValid(token, env)) {
      res.statusCode = 401;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "That connection token is not valid on this server." }));
      return;
    }
    const now = Date.now();
    for (const [key, until] of usedSteps) if (until <= now) usedSteps.delete(key);
    const step = totpMatch(secret, typeof otp === "string" ? otp.replace(/\s+/g, "") : "", now);
    const replayKey =
      step === null
        ? ""
        : createHash("sha256")
            .update((hasToken ? token : "new-client") + "\0" + step)
            .digest("hex");
    if (step === null || usedSteps.has(replayKey)) {
      res.statusCode = 401;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "That pairing code is invalid or already used." }));
      return;
    }
    usedSteps.set(replayKey, now + 90_000);
    if (!hasToken) {
      // Someone who knows the tunnel name and has the current authenticator code gets a new access token.
      const invite = createTunnelInvite("access");
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, paired: true, access: "access", token: invite.token, expiresAt: invite.expiresAt }));
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true, paired: true }));
  });
}
