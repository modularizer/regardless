/** Untrusted client captures never enter the provider cache or server forecast calculations. */
import type { Database } from "../storage/database.js";
import { onlyWeatherProvider, receiptPageSize, weatherSyncUrls, type Cursor, type SyncArchive } from "./archive-sync.js";
import type { ProviderArchiveRow, ReceiptMetadata } from "../weather/provider-archive-port.js";

const matchingUrl = "split_part(provider_url,'?',1) = ANY($1::text[])";
export class PostgresWeatherSync implements SyncArchive {
  constructor(private readonly db: Database, private readonly imported: boolean) {}

  async list(after: Cursor) {
    const { rows } = this.imported
      ? await this.db.pool.query<{ id: string }>(
          "SELECT id FROM browser_weather_captures WHERE id > COALESCE($1::uuid,'00000000-0000-0000-0000-000000000000') ORDER BY id LIMIT $2",
          [after, receiptPageSize + 1])
      : await this.db.pool.query<{ id: string }>(
          `SELECT id FROM provider_response_receipts WHERE ${matchingUrl}
           AND id > COALESCE($2::uuid,'00000000-0000-0000-0000-000000000000') ORDER BY id LIMIT $3`,
          [weatherSyncUrls, after, receiptPageSize + 1]);
    const ids = rows.slice(0, receiptPageSize).map(row => row.id);
    return { ids, after: rows.length > receiptPageSize ? ids.at(-1) ?? null : null };
  }

  async read(id: string): Promise<ProviderArchiveRow | null> {
    if (this.imported) {
      const { rows } = await this.db.pool.query<{ metadata: ReceiptMetadata; bytes_gzip: Buffer; original_bytes: number }>(
        `SELECT c.metadata,p.bytes_gzip,p.original_bytes FROM browser_weather_captures c
           JOIN provider_response_payloads p ON p.sha256=c.payload_sha256 WHERE c.id=$1`, [id]);
      const row = rows[0];
      return row ? { receipt: row.metadata, payload: { checksum: row.metadata.checksum, gzip: row.bytes_gzip, byteLength: row.original_bytes } } : null;
    }
    const { rows } = await this.db.pool.query(
      `SELECT * FROM archived_provider_responses WHERE ${matchingUrl} AND id=$2`, [weatherSyncUrls, id]);
    const row = rows[0];
    if (!row || !onlyWeatherProvider(new URL(row.provider_url))) return null;
    return {
      receipt: { id: row.id, key: row.request_key, providerUrl: row.provider_url, retrievedAt: row.retrieved_at.toISOString(),
        expires: +row.expires_at, status: row.status, contentType: row.content_type, checksum: row.sha256 },
      payload: { checksum: row.sha256, gzip: row.bytes_gzip, byteLength: row.original_bytes },
    };
  }

  async accept({ receipt, payload }: ProviderArchiveRow) {
    if (!this.imported) throw new Error("Only the import archive accepts browser receipts.");
    return this.db.transaction(async client => {
      // Serialize bounded imports so concurrent workers cannot bypass the capture limit.
      await client.query("SELECT pg_advisory_xact_lock(1819141,2179982)");
      const found = await client.query<{ metadata: ReceiptMetadata }>("SELECT metadata FROM browser_weather_captures WHERE id=$1", [receipt.id]);
      const saved = found.rows[0]?.metadata;
      if (saved) {
        if (Object.entries(saved).some(([name, value]) => value !== receipt[name as keyof ReceiptMetadata]))
          throw new Error("Different weather receipts cannot share an ID.");
        return "exists";
      }
      const budget = await client.query<{ full: boolean }>(
        `SELECT count(*) >= 100000 OR COALESCE(sum(compressed_bytes), 0) + $1::bigint > 1073741824 AS full FROM browser_weather_captures`, [payload.gzip.length]);
      if (budget.rows[0]?.full) throw new Error("The browser import archive is full.");
      // These bytes were verified against their content hash before entering this method.
      await client.query("INSERT INTO provider_response_payloads(sha256,bytes_gzip,original_bytes) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [payload.checksum, Buffer.from(payload.gzip), payload.byteLength]);
      await client.query(
        "INSERT INTO browser_weather_captures(id,metadata,payload_sha256,compressed_bytes) VALUES($1,$2,$3,$4)",
        [receipt.id, receipt, payload.checksum, payload.gzip.length]);
      return "inserted";
    });
  }
}
