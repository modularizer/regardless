/** Server-only first browser claim and optional operator recovery. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Database } from "./database.js";
import { primaryProfileId } from "./personal-scope.js";
import { appendEvent } from "../events/postgres.js";

const cookieName = "regardless_browser_admin";
const opaqueToken = /^[A-Za-z0-9_-]{43}$/;
const maxAgeSeconds = 365 * 24 * 3600;
interface AdminRow {
  token_sha256: string;
  revision: number;
  enrolled_at: Date;
}

function digest(token: string): Buffer {
  return createHash("sha256").update(token, "ascii").digest();
}

export function browserAdminToken(cookie: string | undefined): string | undefined {
  const entries = cookie
    ?.split(";")
    .map((item) => item.trim())
    .filter((item) => item.startsWith(cookieName + "="));
  if (entries?.length !== 1) return undefined;
  const value = entries[0]?.slice(cookieName.length + 1);
  return value && opaqueToken.test(value) ? value : undefined;
}

export function browserAdminCookie(token: string, isSecure: boolean): string {
  return (
    cookieName +
    "=" +
    token +
    "; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=" +
    maxAgeSeconds.toString() +
    (isSecure ? "; Secure" : "")
  );
}

export async function localBrowserAdminState(db: Database, token?: string): Promise<"unclaimed" | "admin" | "claimed"> {
  const { rows } = await db.pool.query<AdminRow>("SELECT token_sha256 FROM local_browser_admin WHERE singleton");
  const row = rows[0];
  if (!row) return "unclaimed";
  return token && opaqueToken.test(token) && timingSafeEqual(digest(token), Buffer.from(row.token_sha256, "hex")) ? "admin" : "claimed";
}

/** Losing simultaneous claims do not receive a session. Only token-authorized recovery replaces one. */
export async function claimLocalBrowserAdmin(db: Database, recover: boolean): Promise<string | undefined> {
  const token = randomBytes(32).toString("base64url");
  const hash = digest(token).toString("hex");
  return db.transaction(async (client) => {
    const action = recover
      ? "DO UPDATE SET token_sha256=EXCLUDED.token_sha256, revision=local_browser_admin.revision+1, enrolled_at=clock_timestamp()"
      : "DO NOTHING";
    const { rows } = await client.query<AdminRow>(
      `INSERT INTO local_browser_admin (singleton, token_sha256, revision) VALUES (true, $1, 1)
       ON CONFLICT (singleton) ${action} RETURNING revision, enrolled_at`,
      [hash],
    );
    const entry = rows[0];
    if (!entry) return undefined;
    const key = "browser-admin";
    const now = entry.enrolled_at.toISOString();
    await appendEvent(client, {
      id: randomUUID(),
      type: entry.revision === 1 ? "browser-admin.claimed" : "browser-admin.recovered",
      version: 1,
      aggregateId: key,
      aggregateSequence: entry.revision,
      scope: { ownerId: primaryProfileId },
      correlationId: key,
      occurredAt: now,
      recordedAt: now,
      payload: { actor: "local-admin" },
    });
    return token;
  });
}

type BrowserAdminClaim = { kind: "first" | "recover" } | { kind: "password"; password: string };

export function parseBrowserAdminClaim(body: unknown): BrowserAdminClaim | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const fields = Object.keys(body);
  if (fields.length === 0) return { kind: "first" };
  if (fields.length !== 1) return undefined;
  if (fields[0] === "recover" && "recover" in body && body.recover === true) return { kind: "recover" };
  if (fields[0] === "password" && "password" in body && typeof body.password === "string" && body.password.length <= 512)
    return { kind: "password", password: body.password };
  return undefined;
}
