/** A direct-loopback-only approval surface; no routes to start an agent or request its credentials. */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import type { HttpApp } from "./http-types.js";
import type { AskRunnerAccess } from "../answer-tools/installed-ask-runners.js";
import { discoverInstalledAi } from "../answer-tools/installed-ai.js";
import { decideInstalledAi, InstalledAiError, listInstalledAi } from "../answer-tools/installed-ai-approvals.js";
import {
  browserAdminCookie,
  browserAdminToken,
  claimLocalBrowserAdmin,
  localBrowserAdminState,
  parseBrowserAdminClaim,
} from "../storage/browser-admin.js";
import { adminLoginTokenConfigured, adminPasswordConfigured, hasAdminLoginToken, verifyAdminPassword } from "./admin-password.js";
import { localDatabase } from "../webcams/archive.js";
import { createTunnelInvite, tunnelServerOrigin } from "./tunnel-pairing.js";

type Request = IncomingMessage & { body?: unknown };
interface Response {
  setHeader(name: string, value: string): void;
  status(code: number): Response;
  json(body: unknown): void;
  sendFile(path: string): void;
}
const tokenPattern = /^[a-zA-Z0-9_-]{32,128}$/;
const socketPattern = /^(?:::1|(?:::ffff:)?127\.0\.0\.1)$/i;
const hostPattern = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

type RequestContext = Pick<Request, "headers"> & { socket: { remoteAddress?: string | undefined } };

export function isLocalAiRequest(req: RequestContext): boolean {
  const { host, origin } = req.headers;
  const isLocal = hostPattern.test(host ?? "") && socketPattern.test(req.socket.remoteAddress ?? "");
  return (
    isLocal &&
    (req.headers["sec-fetch-site"] === undefined || ["same-origin", "none"].includes(String(req.headers["sec-fetch-site"]))) &&
    (origin === undefined || origin === "http://" + host || origin === "https://" + host)
  );
}

export function hasInstalledAiAdmin(authorization: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const offered = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!tokenPattern.test(offered) || [env.REGARDLESS_AGENT_TOKEN, env.REGARDLESS_OUTFIT_BOT_TOKEN].includes(offered)) return false;
  if (hasAdminLoginToken(offered, env)) return true;
  const key = env.REGARDLESS_ADMIN_TOKEN;
  return !!key && tokenPattern.test(key) && offered.length === key.length && timingSafeEqual(Buffer.from(key), Buffer.from(offered));
}

function localHeader(req: Request, res: Response): boolean {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (isLocalAiRequest(req)) return true;
  res.status(403).json({ error: "Open AI tools directly on the app server's loopback address." });
  return false;
}

function directLocal(req: RequestContext): boolean {
  return (
    isLocalAiRequest(req) &&
    !Object.keys(req.headers).some(
      (name) =>
        ["forwarded", "via", "x-real-ip", "true-client-ip"].includes(name) || name.startsWith("x-forwarded-") || name.startsWith("cf-"),
    )
  );
}

function requestIsSecure(req: Request): boolean {
  return "encrypted" in req.socket && req.socket.encrypted === true;
}

export function browserAdminMutation(req: RequestContext, secure = false): boolean {
  return directLocal(req) && req.headers.origin === (secure ? "https://" : "http://") + req.headers.host && isJsonWrite(req);
}

function isJsonWrite(req: RequestContext): boolean {
  return (
    req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() === "application/json" && req.headers["x-regardless-local"] === "1"
  );
}

async function authorizedDb(req: Request, res: Response, writing: boolean) {
  if (!localHeader(req, res)) return null;
  if (!directLocal(req)) {
    res.status(403).json({ error: "Open AI tools directly on the app server’s loopback address." });
    return null;
  }
  if (writing && !isJsonWrite(req)) {
    res.status(415).json({ error: "Use the local AI tools page to confirm this decision." });
    return null;
  }
  if (writing && !browserAdminMutation(req, requestIsSecure(req))) {
    res.status(403).json({ error: "Use the local AI tools page to confirm this decision." });
    return null;
  }
  const db = localDatabase();
  if (!db) {
    res.status(503).json({ error: "Enable the local database to review installed AI tools." });
    return null;
  }
  return db;
}

/** Direct loopback is the owner for installed AI. A runner still needs an explicit saved approval. */
export async function installedAskAccess(req: Request, writing = false): Promise<AskRunnerAccess> {
  if (!directLocal(req) || (writing && !browserAdminMutation(req, requestIsSecure(req)))) return { owner: false };
  const db = localDatabase();
  const approved = db && (await listInstalledAi(db).catch(() => [])).find((tool) => tool.id === "claude" && tool.approved);
  return { owner: true, ...(approved ? { approvedClaudeFingerprint: approved.fingerprint } : {}) };
}

function adminCredentialOptions(): { passwordConfigured: boolean; tokenConfigured: boolean } {
  return {
    passwordConfigured: adminPasswordConfigured(),
    tokenConfigured: adminLoginTokenConfigured() || process.env.REGARDLESS_ADMIN_TOKEN !== undefined,
  };
}

function mountBrowserAdminRoutes(app: HttpApp): void {
  app.get("/api/admin/browser", async (req: Request, res: Response) => {
    if (!localHeader(req, res)) return;
    if (!directLocal(req)) {
      res.status(403).json({ error: "Open this page directly on loopback." });
      return;
    }
    const db = localDatabase();
    const options = adminCredentialOptions();
    if (!db) {
      res.json({ state: "unavailable", ...options });
      return;
    }
    try {
      const enrolled = await localBrowserAdminState(db, browserAdminToken(req.headers.cookie));
      const state = hasInstalledAiAdmin(req.headers.authorization) ? "admin" : enrolled;
      res.json(state === "unclaimed" ? { state, ...options, hasTools: (await discoverInstalledAi()).length > 0 } : { state, ...options });
    } catch {
      res.json({ state: "unavailable", ...options });
    }
  });
  app.post("/api/admin/browser", async (req: Request, res: Response) => {
    if (!localHeader(req, res)) return;
    if (!browserAdminMutation(req, requestIsSecure(req))) {
      res.status(403).json({ error: "Enroll from the same-origin app opened directly on loopback." });
      return;
    }
    const claim = parseBrowserAdminClaim(req.body);
    if (!claim) {
      res.status(400).json({ error: "Invalid enrollment request." });
      return;
    }
    const options = adminCredentialOptions();
    if (claim.kind === "first" && (options.passwordConfigured || options.tokenConfigured)) {
      res.status(401).json({ error: "Use the configured admin password or login token." });
      return;
    }
    if (claim.kind === "recover" && !hasInstalledAiAdmin(req.headers.authorization)) {
      res.status(401).json({ error: "A distinct local admin token is required." });
      return;
    }
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ state: "unavailable" });
      return;
    }
    try {
      if (claim.kind === "password" && !(await verifyAdminPassword(claim.password))) {
        res.status(401).json({ error: "Admin password not accepted." });
        return;
      }
      const token = await claimLocalBrowserAdmin(db, claim.kind === "recover" || claim.kind === "password");
      if (!token) {
        res.status(409).json({ state: "claimed", error: "A local admin browser is already enrolled." });
        return;
      }
      res.setHeader("Set-Cookie", browserAdminCookie(token, requestIsSecure(req)));
      res.json({ state: "admin" });
    } catch {
      res.status(503).json({ state: "unavailable", error: "Could not enroll this browser. Check local database migrations." });
    }
  });
}

function respondError(res: Response, error: unknown): void {
  if (error instanceof InstalledAiError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  res.status(503).json({ error: "Could not check installed tools. Check the local database and migrations." });
}

/** Prompt the operator locally at startup when the local archive is enabled. */
function requestStartupReview(): void {
  const db = localDatabase();
  if (!db) return;
  void listInstalledAi(db)
    .then((tools) => {
      const pending = tools.filter((tool) => !tool.approved).length;
      if (pending) console.info(`Installed AI tools: ${pending} awaiting local approval at /ai-tools.`);
    })
    .catch(() => {
      console.warn("Installed AI tools could not be checked. Open /ai-tools after applying local migrations.");
    });
}

async function tunnelAdmin(req: Request): Promise<boolean> {
  if (hasInstalledAiAdmin(req.headers.authorization)) return true;
  const db = localDatabase();
  if (!db) return false;
  try {
    return (await localBrowserAdminState(db, browserAdminToken(req.headers.cookie))) === "admin";
  } catch {
    return false;
  }
}

function tunnelOtpauth(server: string) {
  const secret = process.env.REGARDLESS_TUNNEL_TOTP_SECRET?.trim();
  if (!secret) return null;
  let account = "";
  try {
    account = new URL(server).host;
  } catch {
    /* Keep the generic label. */
  }
  const label = account ? encodeURIComponent("Regardless") + ":" + encodeURIComponent(account) : "Regardless";
  return "otpauth://totp/" + label + "?secret=" + encodeURIComponent(secret) + "&issuer=Regardless&algorithm=SHA1&digits=6&period=30";
}

export function mountInstalledAiRoutes(app: HttpApp): void {
  requestStartupReview();
  mountBrowserAdminRoutes(app);
  app.get("/api/admin/tunnel", async (req: Request, res: Response) => {
    if (!localHeader(req, res)) return;
    if (!directLocal(req)) {
      res.status(403).json({ error: "Open tunnel sharing directly on loopback." });
      return;
    }
    if (!(await tunnelAdmin(req))) {
      res.status(401).json({ error: "Unlock this browser as the local administrator first." });
      return;
    }
    const server = tunnelServerOrigin();
    if (!server) {
      res.status(503).json({ error: "Set the tunnel hostname with npm run tunnel:setup first." });
      return;
    }
    res.json({ server, totpConfigured: !!process.env.REGARDLESS_TUNNEL_TOTP_SECRET?.trim(), otpauth: tunnelOtpauth(server) });
  });
  app.post("/api/admin/tunnel-invite", async (req: Request, res: Response) => {
    if (!localHeader(req, res)) return;
    if (!directLocal(req)) {
      res.status(403).json({ error: "Open tunnel sharing directly on loopback." });
      return;
    }
    try {
      const db = await authorizedDb(req, res, true);
      if (!db) return;
      if (!(await tunnelAdmin(req))) {
        res.status(401).json({ error: "Unlock this browser as the local administrator first." });
        return;
      }
      const server = tunnelServerOrigin();
      if (!server) {
        res.status(503).json({ error: "Set the tunnel hostname with npm run tunnel:setup first." });
        return;
      }
      if (!process.env.REGARDLESS_TUNNEL_TOTP_SECRET?.trim()) {
        res.status(503).json({ error: "TOTP pairing is not configured. Run npm run tunnel:setup." });
        return;
      }
      const access = (req.body as { access?: unknown } | undefined)?.access === "admin" ? "admin" : "access";
      const { token, expiresAt } = createTunnelInvite(access);
      const base = new URL(process.env.REGARDLESS_STATIC_SITE_URL?.trim() || "https://modularizer.github.io/regardless/");
      if (!base.pathname.endsWith("/")) base.pathname += "/";
      const link = new URL("browser-weather-sync.html", base);
      link.hash = new URLSearchParams({ server, token, access, mode: "both", kind: "weather" }).toString();
      res.json({ link: link.href, access, expiresAt, otpauth: tunnelOtpauth(server) });
    } catch {
      res.status(503).json({ error: "Could not create the sharing link. Check the local database." });
    }
  });
  app.get("/api/admin/installed-ai", async (req: Request, res: Response) => {
    try {
      const db = await authorizedDb(req, res, false);
      if (db) res.json({ tools: await listInstalledAi(db) });
    } catch (error) {
      respondError(res, error);
    }
  });
  app.post("/api/admin/installed-ai", async (req: Request, res: Response) => {
    try {
      const db = await authorizedDb(req, res, true);
      if (!db) return;
      await decideInstalledAi(db, req.body);
      res.json({ tools: await listInstalledAi(db) });
    } catch (error) {
      respondError(res, error);
    }
  });
  app.get("/ai-tools", (req: Request, res: Response) => {
    if (!localHeader(req, res)) return;
    if (!directLocal(req)) {
      res.status(403).json({ error: "Open AI tools directly on the app server’s loopback address." });
      return;
    }
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.sendFile(fileURLToPath(new URL("../../public/ai-tools.html", import.meta.url)));
  });
}
