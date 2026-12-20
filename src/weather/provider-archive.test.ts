import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import { getArchivedProviderResponse, providerIdentity, saveProviderResponse } from "./provider-archive.js";
import { getSource } from "./upstream.js";

const pgUrl = process.env.RASTER_TEST_DATABASE_URL;
const url = () => new URL("https://api.open-meteo.com/v1/forecast?test-id=" + randomUUID() + "&models=gfs&secret=private");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("fail-closed weather retrieval", () => {
  it("never calls upstream without a configured PostgreSQL URL", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(getSource(url(), 1000)).rejects.toThrow("PostgreSQL");
    expect(request).not.toHaveBeenCalled();
  });
  it("hashes original requests and keeps non-secret forecast provenance", () => {
    const source = url();
    expect(providerIdentity(source).url).toBe("https://api.open-meteo.com/v1/forecast?models=gfs");
    expect(providerIdentity(new URL(source.href.replace("private", "different"))).key).not.toBe(providerIdentity(source).key);
  });
});

describe.skipIf(!pgUrl)("PostgreSQL provider archive", () => {
  it("keeps two receipts and one exact gzip payload, and can read from a new connection", async () => {
    const db = new Database(pgUrl ?? "");
    const source = url();
    const body = Buffer.concat([Buffer.from("forecast-record"), Buffer.from(randomUUID()), Buffer.from([0x00, 0xfe])]);
    try {
      const row = await saveProviderResponse(db, source, {
        body,
        status: 200,
        contentType: "application/json",
        retrievedAt: new Date().toISOString(),
        expires: Date.now() + 600_000,
      });
      const second = await saveProviderResponse(db, source, {
        body,
        status: 200,
        contentType: "application/json",
        retrievedAt: new Date(Date.now() + 10).toISOString(),
        expires: Date.now() + 600_000,
      });
      expect(row.id).not.toBe(second.id);
      expect(second.body).toEqual(body);
      const query = await db.pool.query<{ receipts: number; payloads: number }>(
        `SELECT count(*)::integer receipts,count(DISTINCT sha256)::integer payloads
        FROM archived_provider_responses WHERE request_key=$1`,
        [providerIdentity(source).key],
      );
      expect(query.rows[0]).toEqual({ receipts: 2, payloads: 1 });
    } finally {
      await db.close();
    }
    const reader = new Database(pgUrl ?? "");
    try {
      expect((await getArchivedProviderResponse(reader, source))?.body).toEqual(body);
    } finally {
      await reader.close();
    }
  });
  it("serves only PostgreSQL readback when a provider response is returned; a cache hit skips upstream", async () => {
    vi.stubEnv("DATABASE_URL", pgUrl);
    const source = url();
    const response = '{"forecast":4}';
    const request = vi.fn(() => new Response(response));
    vi.stubGlobal("fetch", request);
    const first = await getSource(source, 600_000);
    expect(first.body).toBe(response);
    expect((await getSource(source, 600_000)).body).toBe(response);
    expect(request).toHaveBeenCalledTimes(1);
    const reader = new Database(pgUrl ?? "");
    try {
      expect((await getArchivedProviderResponse(reader, source))?.body.toString()).toBe(response);
    } finally {
      await reader.close();
    }
  });
  it("refuses to serve a newly downloaded forecast when the DB rejects its receipt", async () => {
    vi.stubEnv("DATABASE_URL", pgUrl);
    const writer = new Database(pgUrl ?? "");
    const id = randomUUID().replace(/-/g, "");
    const source = url();
    // This constraint targets only this test URL, leaving concurrent tests and all prior rows intact.
    const key = providerIdentity(source).key;
    await writer.pool.query(`ALTER TABLE provider_response_receipts ADD CONSTRAINT fail_${id} CHECK (request_key <> '${key}')`);
    try {
      const request = vi.fn(() => new Response('{"forecast":4}'));
      vi.stubGlobal("fetch", request);
      await expect(getSource(source, 600_000)).rejects.toThrow("saved or read back");
      expect(request).toHaveBeenCalledTimes(1);
      expect(await getArchivedProviderResponse(writer, source)).toBeNull();
    } finally {
      await writer.pool.query(`ALTER TABLE provider_response_receipts DROP CONSTRAINT fail_${id}`);
      await writer.close();
    }
  });
});
