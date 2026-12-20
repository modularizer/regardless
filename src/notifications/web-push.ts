/** Opt-in Web Push. The browser opts in; provider acceptance does not prove delivery. */
import { createECDH, createHash, ECDH, randomUUID } from "node:crypto";
import { lookup } from "node:dns";
import { request } from "node:https";
import { generateRequestDetails } from "web-push";
import { homeBookmarkPaths } from "../answer-tools/home-layout.js";
import { appendEvent } from "../events/postgres.js";
import type { Database, DatabaseClient } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";
import { isPublicAddress } from "../webcams/source.js";

export class WebPushError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export const pushPagePaths = homeBookmarkPaths;
export const pushImagePaths = ["/pwa-icon-192.png", "/pwa-icon-512.png"] as const;
export const maxPushDevices = 8;
const providerEndpoints: Readonly<Record<string, RegExp>> = {
  "fcm.googleapis.com": /^\/fcm\/send\/[A-Za-z0-9_-]{6,512}(?::[A-Za-z0-9_-]{8,1024})?$/,
  "updates.push.services.mozilla.com": /^\/wpush\/v[12]\/[A-Za-z0-9_-]{12,1024}={0,2}$/,
  "web.push.apple.com": /^\/[A-Za-z0-9_-]{12,1024}={0,2}$/,
};
const ordinaryText = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;
type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime: number | null };
type VapidDetails = { subject: string; publicKey: string; privateKey: string };
type NotificationMessage = {
  title: string;
  body?: string;
  path: (typeof pushPagePaths)[number];
  image?: (typeof pushImagePaths)[number];
  actions?: { action: string; title: string; path: (typeof pushPagePaths)[number] }[];
};
type SubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string; expires_at: Date | null; generation: string };
type Form = Record<string, unknown>;
type Delivery = (subscription: PushSubscription, message: NotificationMessage, vapid: VapidDetails) => Promise<number>;

function form(input: unknown, required: readonly string[], optional: readonly string[] = []): Form {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) ||
    !required.every((key) => Object.hasOwn(input, key))
  )
    throw new WebPushError("Send the required notification fields.");
  const result: Form = {};
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string" || (!required.includes(key) && !optional.includes(key)))
      throw new WebPushError("Unexpected notification field.");
    const own = Object.getOwnPropertyDescriptor(input, key);
    if (!own || !("value" in own)) throw new WebPushError("Invalid notification field.");
    result[key] = own.value;
  }
  return result;
}
function oneOf<T extends string>(input: unknown, options: readonly T[]): T {
  const value = options.find((option) => option === input);
  if (value === undefined) throw new WebPushError("Use a supported public Regardless page or image.");
  return value;
}
function text(input: unknown, max: number): string {
  if (typeof input !== "string" || input.length > max || !input.trim() || ordinaryText.test(input))
    throw new WebPushError("Use short, plain notification text.");
  return input.trim();
}
function keyBytes(input: unknown, length: number): Buffer {
  if (typeof input !== "string" || input.length > 90 || !/^[-_A-Za-z0-9]+$/.test(input))
    throw new WebPushError("Invalid push encryption key.");
  const raw = Buffer.from(input, "base64url");
  if (raw.length !== length || raw.toString("base64url") !== input) throw new WebPushError("Invalid push encryption key.");
  return raw;
}
export function parseSubscriptionEndpoint(input: unknown): URL {
  if (typeof input !== "string" || input.length > 1600 || !/^https:\/\/[a-z.]+\/[/:A-Za-z0-9_=-]+$/.test(input) || ordinaryText.test(input))
    throw new WebPushError("Use an HTTPS endpoint from a supported browser push service.");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new WebPushError("Use an HTTPS endpoint from a supported browser push service.");
  }
  if (
    !Object.hasOwn(providerEndpoints, url.hostname) ||
    !providerEndpoints[url.hostname]!.test(url.pathname) ||
    url.href !== input ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  )
    throw new WebPushError("Use an HTTPS endpoint from a supported browser push service.");
  return url;
}
function expiration(input: unknown, now: number): number | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input <= now || input > now + 10 * 366 * 24 * 60 * 60 * 1000)
    throw new WebPushError("This browser subscription has expired or its expiration is invalid.");
  return input;
}
export function parsePushSubscription(input: unknown, now = Date.now()): PushSubscription {
  const { endpoint, keys, expirationTime } = form(input, ["endpoint", "keys"], ["expirationTime"]);
  const { p256dh, auth } = form(keys, ["p256dh", "auth"]);
  const publicKey = keyBytes(p256dh, 65);
  if (publicKey[0] !== 4) throw new WebPushError("Invalid push encryption key.");
  try {
    ECDH.convertKey(publicKey, "prime256v1");
  } catch {
    throw new WebPushError("Invalid push encryption key.");
  }
  return {
    endpoint: parseSubscriptionEndpoint(endpoint).href,
    keys: { p256dh: publicKey.toString("base64url"), auth: keyBytes(auth, 16).toString("base64url") },
    expirationTime: expiration(expirationTime, now),
  };
}

export function parsePushMessage(input: unknown): NotificationMessage {
  const { title, body, path, image, actions } = form(input, ["title"], ["body", "path", "image", "actions"]);
  const result: NotificationMessage = { title: text(title, 80), path: path === undefined ? "/" : oneOf(path, pushPagePaths) };
  if (body !== undefined) result.body = text(body, 220);
  if (image !== undefined) result.image = oneOf(image, pushImagePaths);
  if (actions !== undefined) {
    if (!Array.isArray(actions) || actions.length > 2) throw new WebPushError("Choose at most two notification actions.");
    const seen = new Set<string>();
    result.actions = Array.from({ length: actions.length }, (_, i) => {
      const item = Object.getOwnPropertyDescriptor(actions, String(i));
      if (!item || !("value" in item)) throw new WebPushError("Invalid notification action.");
      const { action, title: label, path: target } = form(item.value, ["action", "title", "path"]);
      if (
        typeof action !== "string" ||
        action.length > 24 ||
        !/^[a-z][a-z0-9-]{0,23}$/.test(action) ||
        ordinaryText.test(action) ||
        seen.has(action)
      )
        throw new WebPushError("Use distinct action IDs in lowercase.");
      seen.add(action);
      return { action, title: text(label, 32), path: oneOf(target, pushPagePaths) };
    });
  }
  return result;
}
export function readVapidConfig(env: NodeJS.ProcessEnv = process.env): VapidDetails | null {
  const { WEB_PUSH_VAPID_SUBJECT: subject, WEB_PUSH_VAPID_PUBLIC_KEY: publicKey, WEB_PUSH_VAPID_PRIVATE_KEY: privateKey } = env;
  if (!subject || !publicKey || !privateKey || subject.length > 320 || ordinaryText.test(subject)) return null;
  if (!/^mailto:[^@\s?]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(subject)) {
    let contact: URL;
    try {
      contact = new URL(subject);
    } catch {
      return null;
    }
    if (
      contact.protocol !== "https:" ||
      !contact.hostname.includes(".") ||
      contact.username ||
      contact.password ||
      contact.hash ||
      contact.hostname === "localhost" ||
      contact.hostname.endsWith(".localhost")
    )
      return null;
  }
  try {
    const key = keyBytes(publicKey, 65),
      secret = keyBytes(privateKey, 32);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(secret);
    if (!key.equals(ecdh.getPublicKey())) return null;
  } catch {
    return null;
  }
  return { subject, publicKey, privateKey };
}

const endpointDigest = (value: string) => createHash("sha256").update(value).digest("hex");
async function subscriptionEvent(client: DatabaseClient, owner: string, type: "subscribed" | "removed" | "expired", count: number) {
  const id = randomUUID(),
    at = new Date().toISOString();
  await appendEvent(client, {
    id,
    type: "web-push." + type,
    version: 1,
    aggregateId: id,
    aggregateSequence: 1,
    scope: { ownerId: owner },
    correlationId: id,
    occurredAt: at,
    recordedAt: at,
    payload: { count },
  });
}

export async function readPushStatus(
  db: Database | null,
): Promise<{ available: boolean; publicKey: string | null; subscriptions: number }> {
  const config = readVapidConfig();
  if (!db) return { available: false, publicKey: null, subscriptions: 0 };
  const query = await db.pool.query<{ count: number }>(`SELECT count FROM profile_push_subscription_summary WHERE owner_id=$1`, [
    personalOwner(),
  ]);
  return { available: config !== null, publicKey: config?.publicKey ?? null, subscriptions: query.rows[0]?.count ?? 0 };
}
export async function savePushSubscription(db: Database, input: unknown): Promise<{ subscribed: true }> {
  const sub = parsePushSubscription(input),
    owner = personalOwner();
  if (!readVapidConfig()) throw new WebPushError("Set up Web Push on this server before subscribing.", 503);
  const digest = endpointDigest(sub.endpoint),
    expirationDate = sub.expirationTime === null ? null : new Date(sub.expirationTime);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["web-push:" + owner]);
    const expired = await client.query("DELETE FROM web_push_subscriptions WHERE owner_id=$1 AND expires_at <= clock_timestamp()", [owner]);
    if (expired.rowCount) await subscriptionEvent(client, owner, "expired", expired.rowCount);
    const count = await client.query<{ count: number; exists: boolean }>(
      `SELECT count(*)::int AS count,
      COALESCE(bool_or(endpoint_digest=$2),false) AS exists FROM web_push_subscriptions WHERE owner_id=$1`,
      [owner, digest],
    );
    if ((count.rows[0]?.count ?? 0) >= maxPushDevices && !count.rows[0]?.exists)
      throw new WebPushError("This profile has reached its browser notification limit.", 409);
    const saved = await client.query(
      `INSERT INTO web_push_subscriptions(id,owner_id,endpoint_digest,endpoint,p256dh,auth,expires_at,generation)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(endpoint_digest) DO UPDATE SET p256dh=excluded.p256dh,
      auth=excluded.auth,expires_at=excluded.expires_at,generation=excluded.generation,updated_at=clock_timestamp()
      WHERE web_push_subscriptions.owner_id=excluded.owner_id RETURNING id`,
      [randomUUID(), owner, digest, sub.endpoint, sub.keys.p256dh, sub.keys.auth, expirationDate, randomUUID()],
    );
    if (!saved.rowCount) throw new WebPushError("This browser is already subscribed on another profile. Disable it there first.", 409);
    await subscriptionEvent(client, owner, "subscribed", 1);
    return { subscribed: true };
  });
}

export async function removePushSubscription(db: Database, input: unknown): Promise<{ removed: boolean }> {
  const { endpoint } = form(input, ["endpoint"]);
  const digest = endpointDigest(parseSubscriptionEndpoint(endpoint).href),
    owner = personalOwner();
  return db.transaction(async (client) => {
    const result = await client.query("DELETE FROM web_push_subscriptions WHERE owner_id=$1 AND endpoint_digest=$2", [owner, digest]);
    if (result.rowCount) await subscriptionEvent(client, owner, "removed", result.rowCount);
    return { removed: !!result.rowCount };
  });
}

function getPublicProviderIp(hostname: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const end = () => reject(new Error("Push provider lookup timed out"));
    if (signal.aborted) {
      end();
      return;
    }
    signal.addEventListener("abort", end, { once: true });
    lookup(hostname, { family: 4, all: true }, (error, answers) => {
      signal.removeEventListener("abort", end);
      if (error || !answers[0] || answers.some((value) => !isPublicAddress(value.address))) {
        reject(new Error("Push provider address is unavailable"));
        return;
      }
      resolve(answers[0].address);
    });
  });
}
/** VAPID/authenticated encryption request; no network I/O until deliver() pins the provider. */
export function preparePushRequest(subscription: PushSubscription, message: NotificationMessage, vapid: VapidDetails) {
  parseSubscriptionEndpoint(subscription.endpoint);
  const encrypted = generateRequestDetails({ endpoint: subscription.endpoint, keys: subscription.keys }, JSON.stringify(message), {
    vapidDetails: vapid,
    TTL: 120,
    contentEncoding: "aes128gcm",
    urgency: "normal",
  });
  if (
    encrypted.endpoint !== subscription.endpoint ||
    encrypted.method !== "POST" ||
    !Buffer.isBuffer(encrypted.body) ||
    encrypted.body.length > 4096
  )
    throw new Error("Push encryption did not produce the expected request");
  return encrypted;
}
async function deliver(subscription: PushSubscription, message: NotificationMessage, vapid: VapidDetails): Promise<number> {
  const url = parseSubscriptionEndpoint(subscription.endpoint),
    encrypted = preparePushRequest(subscription, message, vapid);
  const signal = AbortSignal.timeout(7000);
  const address = await getPublicProviderIp(url.hostname, signal);
  return new Promise((resolve, reject) => {
    // Direct pinned public IPv4, verified SNI/certificate, no redirects or configured proxy.
    const req = request(
      {
        hostname: address,
        servername: url.hostname,
        method: "POST",
        port: 443,
        path: url.pathname,
        headers: { ...encrypted.headers, Host: url.hostname },
        agent: false,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy(); // Web Push responses are opaque; do not consume a provider-supplied body.
        resolve(status);
      },
    );
    req.on("error", reject);
    req.end(encrypted.body);
  });
}

export async function sendProfilePush(
  db: Database,
  input: unknown,
  sender: Delivery = deliver,
): Promise<{ sent: number; failed: number; removed: number }> {
  const message = parsePushMessage(input),
    owner = personalOwner(),
    config = readVapidConfig();
  if (!config) throw new WebPushError("Set up Web Push on this server before sending.", 503);
  const read = await db.transaction(async (client) => {
    const expired = await client.query("DELETE FROM web_push_subscriptions WHERE owner_id=$1 AND expires_at <= clock_timestamp()", [owner]);
    if (expired.rowCount) await subscriptionEvent(client, owner, "expired", expired.rowCount);
    const { rows } = await client.query<SubscriptionRow>(
      `SELECT id::text,endpoint,p256dh,auth,expires_at,generation
      FROM web_push_subscriptions WHERE owner_id=$1 AND (expires_at IS NULL OR expires_at > clock_timestamp())
      ORDER BY updated_at DESC LIMIT $2`,
      [owner, maxPushDevices],
    );
    return { rows, expired: expired.rowCount ?? 0 };
  });
  const outcomes = await Promise.all(
    read.rows.map(async (row) => {
      try {
        const subscription = parsePushSubscription({
          endpoint: row.endpoint,
          keys: { auth: row.auth, p256dh: row.p256dh },
          expirationTime: row.expires_at?.getTime() ?? null,
        });
        return { row, status: await sender(subscription, message, config) };
      } catch {
        return { row, status: 0 };
      } // Never report/log push provider bodies or private endpoint URLs.
    }),
  );
  const dead = outcomes.filter(({ status }) => status === 404 || status === 410);
  let removed = read.expired;
  if (dead.length) {
    removed += await db.transaction(async (client) => {
      let count = 0;
      for (const { row } of dead) {
        // Never delete an endpoint that was concurrently replaced with new keys.
        const deleted = await client.query("DELETE FROM web_push_subscriptions WHERE owner_id=$1 AND id=$2 AND generation=$3", [
          owner,
          row.id,
          row.generation,
        ]);
        count += deleted.rowCount ?? 0;
      }
      if (count) await subscriptionEvent(client, owner, "expired", count);
      return count;
    });
  }
  const sent = outcomes.filter(({ status }) => status >= 200 && status < 300).length;
  return { sent, failed: outcomes.length - sent, removed };
}
