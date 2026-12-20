/** Postgres implementation of the same immutable archive port used in the browser. */
import { Database } from "../storage/database.js";
import {
  ProviderArchive, ProviderArchiveError, type IncomingProviderResponse, type ProviderArchiveRow, type ProviderArchiveStore, type ProviderDateRange, type ProviderRangeReceipt,
} from "./provider-archive-port.js";
export { ProviderArchiveError, providerIdentity } from "./provider-archive-port.js";
export type { ProviderReceipt } from "./provider-archive-port.js";

let shared: Database | undefined;
export function providerDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url)
    throw new ProviderArchiveError(
      "PostgreSQL is not configured. Start Regardless with npm run dev, npm start, or Docker Compose.",
      "weather_archive_unconfigured",
    );
  return (shared ??= new Database(url));
}

interface Row {
  id: string;
  request_key: string;
  provider_url: string;
  retrieved_at: Date;
  expires_at: Date;
  status: number;
  content_type: string | null;
  sha256: string;
  bytes_gzip: Buffer;
  original_bytes: number;
}

function stored(row: Row): ProviderArchiveRow {
  return {
    receipt: {
      id: row.id, key: row.request_key, providerUrl: row.provider_url, retrievedAt: row.retrieved_at.toISOString(),
      expires: +row.expires_at, status: row.status, contentType: row.content_type, checksum: row.sha256,
    },
    payload: { checksum: row.sha256, gzip: row.bytes_gzip, byteLength: row.original_bytes },
  };
}

export class PostgresProviderStore implements ProviderArchiveStore {
  constructor(private readonly db: Database) {}

  async latest(key: string, minimumExpiry?: number) {
    const { rows } = await this.db.pool.query<Row>(
      `SELECT * FROM archived_provider_responses WHERE request_key=$1 AND ($2::timestamptz IS NULL OR expires_at>$2)
       ORDER BY retrieved_at DESC,id DESC LIMIT 1`, [key, minimumExpiry !== undefined ? new Date(minimumExpiry) : null]);
    return rows[0] ? stored(rows[0]) : null;
  }

  async byDate(key: string, zone: string, first: string, last: string) {
    const { rows } = await this.db.pool.query<Row>(
      `WITH recent AS (
        SELECT DISTINCT ON ((retrieved_at AT TIME ZONE $2)::date) id
        FROM provider_response_receipts
        WHERE request_key=$1
          AND retrieved_at >= ($3::date::timestamp AT TIME ZONE $2)
          AND retrieved_at < (($4::date + 1)::timestamp AT TIME ZONE $2)
          AND status=200
        ORDER BY (retrieved_at AT TIME ZONE $2)::date, retrieved_at DESC, id DESC
      ) SELECT archived.* FROM recent JOIN archived_provider_responses archived USING (id)
      ORDER BY archived.retrieved_at DESC, archived.id DESC`, [key, zone, first, last],
    );
    return rows.map(stored);
  }

  async append({ receipt, payload }: ProviderArchiveRow) {
    await this.db.transaction(async (client) => {
      await client.query(
        "INSERT INTO provider_response_payloads(sha256,bytes_gzip,original_bytes) VALUES ($1,$2,$3) ON CONFLICT(sha256) DO NOTHING",
        [payload.checksum, Buffer.from(payload.gzip), payload.byteLength],
      );
      await client.query(
        `INSERT INTO provider_response_receipts
        (id,request_key,provider_url,retrieved_at,expires_at,status,content_type,payload_sha256)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [
          receipt.id, receipt.key, receipt.providerUrl, receipt.retrievedAt, new Date(receipt.expires),
          receipt.status, receipt.contentType, receipt.checksum,
        ],
      );
    });
  }
}

function archiveUnavailable(cause: unknown) {
  if (cause instanceof ProviderArchiveError) return cause;
  const pgCode = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
  if (pgCode === "42P01" || pgCode === "42883")
    return new ProviderArchiveError(
      "The forecast database needs an update. Run setup again or rebuild with Docker Compose.",
      "weather_archive_schema",
    );
  return new ProviderArchiveError();
}

async function use<T>(db: Database, work: (archive: ProviderArchive) => Promise<T>) {
  try { return await work(new ProviderArchive(new PostgresProviderStore(db))); }
  catch (cause) { throw archiveUnavailable(cause); }
}

export const browserOfflineArchive = false;
export const getArchivedProviderResponse = (db: Database, url: URL, scope?: string, allowExpired = false) =>
  use(db, archive => archive.read(url, scope, allowExpired));
export const getProviderCapturesByDate = (db: Database, url: URL, zone: string, first: string, last: string) =>
  use(db, archive => archive.captures(url, zone, first, last));
export const saveProviderResponse = (db: Database, url: URL, input: IncomingProviderResponse, scope?: string) =>
  use(db, archive => archive.save(url, input, scope));

// Keep range reads working during a dev hot reload before the startup upgrade runs.
const unindexedRangeShape = `split_part(provider_url, '?', 1) || '?' || COALESCE((
  SELECT string_agg(
    CASE WHEN split_part(part, '=', 1) IN ('daily', 'hourly')
      THEN split_part(part, '=', 1) || '=' ELSE part END, '&'
    ORDER BY (CASE WHEN split_part(part, '=', 1) IN ('daily', 'hourly')
      THEN split_part(part, '=', 1) || '=' ELSE part END) COLLATE "C")
  FROM regexp_split_to_table(split_part(provider_url, '?', 2), '&') AS p(part)
  WHERE split_part(part, '=', 1) NOT IN ('start_date', 'end_date')
), '')`;

/** Metadata only: old receipts participate without a backfill or a payload scan. */
export async function getArchivedProviderRanges(db: Database, range: ProviderDateRange, stableThrough: string): Promise<ProviderRangeReceipt[]> {
  const query = (useIndex: boolean) => db.pool.query<Pick<Row, "id" | "request_key" | "provider_url" | "retrieved_at" | "expires_at">>(
      `WITH usable AS (
        SELECT DISTINCT ON (request_key) id, request_key, provider_url, retrieved_at, expires_at
        FROM provider_response_receipts
        WHERE status = 200 AND (
          provider_url LIKE 'https://archive-api.open-meteo.com/v1/archive?%'
          OR provider_url LIKE 'https://previous-runs-api.open-meteo.com/v1/forecast?%'
        )
        AND (${useIndex
          ? "md5(weather_archive_range_shape(provider_url)) = md5($1) AND weather_archive_range_shape(provider_url) = $1"
          : `provider_url LIKE split_part($1, '?', 1) || '?%' AND (${unindexedRangeShape}) = $1`})
        AND substring(provider_url from '[?&]start_date=([0-9-]{10})') <= $3
        AND substring(provider_url from '[?&]end_date=([0-9-]{10})') >= $2
        AND (expires_at > now() OR substring(provider_url from '[?&]start_date=([0-9-]{10})') <= $4)
        ORDER BY request_key, retrieved_at DESC, id DESC
      )
      SELECT * FROM usable ORDER BY retrieved_at DESC, id DESC`, [range.shape, range.from, range.until, stableThrough]);
  try {
    const { rows } = await query(true).catch(cause => {
      if (cause?.code !== "42883") throw cause;
      return query(false);
    });
    return rows.map(row => ({ id:row.id, key:row.request_key, providerUrl:row.provider_url,
      expires:+row.expires_at, retrievedAt:row.retrieved_at.toISOString() }));
  } catch (cause) { throw archiveUnavailable(cause); }
}
