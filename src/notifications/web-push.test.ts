import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import {
  parsePushMessage,
  parsePushSubscription,
  parseSubscriptionEndpoint,
  preparePushRequest,
  readPushStatus,
  readVapidConfig,
  removePushSubscription,
  savePushSubscription,
  sendProfilePush,
} from "./web-push.js";

const endpoint = "https://fcm.googleapis.com/fcm/send/BrowserSampleTestOnly_not_a_real_endpoint";
const publicKey = createECDH("prime256v1").generateKeys("base64url");
const auth = randomBytes(16).toString("base64url");
const trial = { endpoint, keys: { p256dh: publicKey, auth }, expirationTime: null };
const vapid = createECDH("prime256v1");
vapid.generateKeys();
const env = {
  WEB_PUSH_VAPID_SUBJECT: "mailto:ops@example.com",
  WEB_PUSH_VAPID_PUBLIC_KEY: vapid.getPublicKey("base64url"),
  WEB_PUSH_VAPID_PRIVATE_KEY: Buffer.from(vapid.getPrivateKey().toString("hex").padStart(64, "0"), "hex").toString("base64url"),
};

describe("web push boundaries", () => {
  it("accepts only exact public provider endpoints without proxy-like structures", () => {
    expect(parseSubscriptionEndpoint(endpoint).host).toBe("fcm.googleapis.com");
    expect(parseSubscriptionEndpoint("https://updates.push.services.mozilla.com/wpush/v2/BrowserSampleTestOnly").host).toBe(
      "updates.push.services.mozilla.com",
    );
    expect(parseSubscriptionEndpoint("https://web.push.apple.com/BrowserSampleTestOnly").host).toBe("web.push.apple.com");
    const rejected = [
      "https://192.168.0.1/test",
      "http://fcm.googleapis.com/fcm/send/abcdef",
      "https://fcm.googleapis.com:443/fcm/send/abcdef",
      "https://fcm.googleapis.com.evil.net/fcm/send/abcdef",
      "https://evil.net@fcm.googleapis.com/fcm/send/abcdef",
      "https://fcm.googleapis.com/fcm/send/abcdef?next=/another",
      "https://fcm.googleapis.com/fcm/send/abc#z",
      "https://fcm.googleapis.com/fcm/send/%2e%2e",
      "https://updates.push.services.mozilla.com/healthz",
      "https://sub.web.push.apple.com/BrowserSampleTestOnly",
      "https://web.push.apple.com//BrowserSampleTestOnly",
      "https://fcm.googleapis.com/fcm/send/abcdef\n",
    ];
    for (const value of rejected) expect(() => parseSubscriptionEndpoint(value), value).toThrow();
  });
  it("checks actual P-256 subscription keys and rejects past/excessive expiration", () => {
    expect(parsePushSubscription(trial)).toEqual(trial);
    for (const body of [
      { ...trial, ownerId: "someone" },
      { ...trial, expirationTime: 1 },
      { ...trial, expirationTime: Number.MAX_SAFE_INTEGER },
      { ...trial, keys: { ...trial.keys, auth: auth + "=" } },
      { ...trial, keys: { ...trial.keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } },
    ])
      expect(() => parsePushSubscription(body)).toThrow();
  });
  it("validates same-origin payload destinations and caps actions and text", () => {
    const valid = {
      title: "Weather changed",
      body: "Rain now starts at 3.",
      path: "/watch.html",
      image: "/pwa-icon-512.png",
      actions: [
        { action: "compare", title: "See forecast", path: "/ask.html" },
        { action: "home", title: "Home", path: "/" },
      ],
    };
    expect(parsePushMessage(valid)).toEqual(valid);
    expect(parsePushMessage({ title: "Hello" })).toEqual({ title: "Hello", path: "/" });
    const rejected = [
      { path: "/ask.html?ask=run" },
      { path: "//other.com/" },
      { path: "/pwa-icon-512.png" },
      { image: "/wardrobePhoto/private" },
      { image: "https://image.example/img.png" },
      { image: "/pwa-icon-512.png?foo" },
      {
        actions: [
          { action: "open", title: "Home", path: "/" },
          { action: "open", title: "Home", path: "/" },
        ],
      },
      { actions: [{ action: "open\n", title: "Home", path: "/" }] },
      { actions: [{ action: "open", title: "Home", path: "/agent-action" }] },
      { title: "x".repeat(81) },
      { body: "one\ntwo" },
      { title: "\u202EHidden" },
    ];
    for (const patch of rejected) expect(() => parsePushMessage({ ...valid, ...patch })).toThrow();
  });
  it("builds VAPID authenticated ciphertext without sending a notification", () => {
    const encryption = preparePushRequest(parsePushSubscription(trial), parsePushMessage({ title: "Only a test" }), readVapidConfig(env)!);
    expect(encryption.endpoint).toBe(endpoint);
    expect(Buffer.isBuffer(encryption.body)).toBe(true);
    expect(encryption.body?.includes(Buffer.from("Only a test"))).toBe(false);
    const headers = Object.fromEntries(Object.entries(encryption.headers).map(([k, v]) => [k.toLowerCase(), v]));
    expect(headers["content-encoding"]).toBe("aes128gcm");
    expect(headers["authorization"]).toMatch(/^vapid t=/);
  });
  it("checks VAPID key pairing and does not advertise secrets", async () => {
    expect(readVapidConfig(env)).toEqual({
      subject: env.WEB_PUSH_VAPID_SUBJECT,
      publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY,
      privateKey: env.WEB_PUSH_VAPID_PRIVATE_KEY,
    });
    expect(readVapidConfig({ ...env, WEB_PUSH_VAPID_PUBLIC_KEY: publicKey })).toBeNull();
    expect(await readPushStatus(null)).toEqual({ available: false, publicKey: null, subscriptions: 0 });
  });
});

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("scoped browser notification subscriptions", () => {
  it("keeps opt-in private, sends only through mocked delivery, expires 404/410 and ignores redirects", async () => {
    const db = new Database(dbUrl ?? "");
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    try {
      const [first, second] = await Promise.all(
        ["a", "b"].map((name) => saveHouseholdProfile(db, { name: "push-" + name + "-" + randomUUID(), relationship: "other" })),
      );
      const a = first!.id,
        b = second!.id;
      const one = { ...trial, endpoint: endpoint + "one" },
        two = { ...trial, endpoint: endpoint + "two" },
        three = { ...trial, endpoint: endpoint + "three" };
      const four = { ...trial, endpoint: endpoint + "four" },
        different = { ...trial, endpoint: endpoint + "other-profile" };
      await expect(withPersonalOwner(a, () => savePushSubscription(db, one))).resolves.toEqual({ subscribed: true });
      await expect(withPersonalOwner(a, () => savePushSubscription(db, one))).resolves.toEqual({ subscribed: true });
      await expect(withPersonalOwner(b, () => savePushSubscription(db, one))).rejects.toMatchObject({ status: 409 });
      await expect(withPersonalOwner(b, () => removePushSubscription(db, { endpoint: one.endpoint }))).resolves.toEqual({ removed: false });
      await withPersonalOwner(a, async () => {
        await savePushSubscription(db, two);
        await savePushSubscription(db, three);
        await savePushSubscription(db, four);
      });
      await withPersonalOwner(b, () => savePushSubscription(db, different));
      const status = await withPersonalOwner(a, () => readPushStatus(db));
      expect(status).toEqual({ available: true, publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY, subscriptions: 4 });
      const mockedDelivery = vi.fn(async ({ endpoint: target }: { endpoint: string }) =>
        target === one.endpoint ? 410 : target === two.endpoint ? 404 : target === three.endpoint ? 302 : 201,
      );
      const result = await withPersonalOwner(a, () => sendProfilePush(db, { title: "Test", image: "/pwa-icon-512.png" }, mockedDelivery));
      expect(result).toEqual({ sent: 1, failed: 3, removed: 2 });
      expect(mockedDelivery).toHaveBeenCalledTimes(4);
      expect(mockedDelivery.mock.calls.map((call) => call[0].endpoint)).not.toContain(different.endpoint);
      expect((await withPersonalOwner(a, () => readPushStatus(db))).subscriptions).toBe(2);
      // An old provider response cannot delete a subscription refreshed while the request was in flight.
      const race = await withPersonalOwner(a, () =>
        sendProfilePush(db, { title: "Refresh test" }, async (sub) => {
          if (sub.endpoint !== four.endpoint) return 429;
          await savePushSubscription(db, four);
          return 410;
        }),
      );
      expect(race).toEqual({ sent: 0, failed: 2, removed: 0 });
      expect((await withPersonalOwner(a, () => readPushStatus(db))).subscriptions).toBe(2);
      expect((await withPersonalOwner(b, () => readPushStatus(db))).subscriptions).toBe(1);
      expect(await withPersonalOwner(b, () => removePushSubscription(db, { endpoint: different.endpoint }))).toEqual({ removed: true });
      expect((await withPersonalOwner(b, () => readPushStatus(db))).subscriptions).toBe(0);
      const events = await db.pool.query(
        "SELECT payload FROM domain_events WHERE owner_id=ANY($1::text[]) AND event_type LIKE 'web-push.%'",
        [[a, b]],
      );
      expect(events.rows.length).toBeGreaterThan(1);
      expect(events.rows.every((row) => Object.keys(row.payload).join("") === "count")).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await db.close();
    }
  });
});
