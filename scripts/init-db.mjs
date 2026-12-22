/** Install the baseline and additive upgrades. Never drop or reset data. */
import { readFile } from "node:fs/promises";
import pg from "pg";
async function ensureRangeCoverage(client) {
  const { rows: [schema] } = await client.query(`SELECT
    to_regprocedure('public.weather_archive_range_shape(text)') IS NOT NULL AS shape,
    to_regclass('public.provider_response_range_shape') IS NOT NULL AS range_index`);
  if (schema.shape && schema.range_index) return false;
  const sql = await readFile(new URL("../db/migrations/0002_open_meteo_range_coverage.sql", import.meta.url), "utf8");
  await client.query(sql);
  return true;
}

async function ensureDailyWeatherIndex(client) {
  const { rows: [schema] } = await client.query(`SELECT
    to_regclass('public.weather_day_blocks') IS NOT NULL AND
    to_regclass('public.weather_day_readings') IS NOT NULL AND
    to_regclass('public.weather_daily_history') IS NOT NULL AS installed`);
  if (schema.installed) return false;
  await client.query(await readFile(new URL("../db/migrations/0003_daily_weather_index.sql", import.meta.url), "utf8"));
  return true;
}

async function ensureStructuredArchive(client) {
  const { rows: [schema] } = await client.query("SELECT to_regclass('public.weather_structured_archive_receipts') IS NOT NULL AND to_regprocedure('public.notify_structured_weather_archive()') IS NOT NULL AS installed");
  if (schema.installed) return false;
  await client.query(await readFile(new URL("../db/migrations/0004_structured_archive.sql", import.meta.url), "utf8"));
  return true;
}

async function ensureSurfSamples(client) {
  const {rows: [schema]} = await client.query(`SELECT to_regclass('public.surf_readings_with_provenance') IS NOT NULL
    AND to_regclass('public.surf_water_batches') IS NOT NULL AS installed`);
  if (schema.installed) return false;
  await client.query(await readFile(new URL("../db/migrations/0005_surf_samples.sql",import.meta.url),"utf8"));
  return true;
}

async function ensureHomeWeatherSnapshots(client) {
  const {rows:[schema]}=await client.query(`SELECT to_regclass('public.home_weather_snapshot_rows') IS NOT NULL
    AND to_regclass('public.home_weather_snapshots_key') IS NOT NULL AS installed`);
  if(schema.installed)return false;
  await client.query(await readFile(new URL("../db/migrations/0006_home_weather_snapshots.sql",import.meta.url),"utf8"));
  return true;
}

export async function initializeArchive(databaseUrl) {
  if (typeof databaseUrl !== "string" || !databaseUrl) throw new Error("Set DATABASE_URL for a dedicated PostgreSQL database.");
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='25s'");
    await client.query("SET LOCAL search_path=public,pg_catalog");
    await client.query("SELECT pg_advisory_xact_lock(1819141,2179981)");
    const sql = await readFile(new URL("../db/migrations/0001_initial.sql", import.meta.url), "utf8");
    const existing = await client.query("SELECT to_regclass('public.regardless_schema_baseline') IS NOT NULL AS installed");
    if (existing.rows[0].installed) {
      const version = await client.query("SELECT version FROM public.regardless_schema_baseline");
      if (version.rows.length !== 1 || version.rows[0]?.version !== 1) throw new Error("The database baseline marker is not recognized.");
      const capability = await client.query(`SELECT to_regclass('public.provider_response_payloads') IS NOT NULL AS payloads,
        to_regclass('public.provider_response_receipts') IS NOT NULL AS receipts,
        to_regclass('public.archived_provider_responses') IS NOT NULL AS archive`);
      const installed = Object.values(capability.rows[0]).filter(Boolean).length;
      if (installed !== 0 && installed !== 3) throw new Error("The database provider archive is incomplete. Check the schema.");
      if (!installed) {
        const archive = sql.split("-- BEGIN PROVIDER RESPONSE ARCHIVE")[1]?.split("-- END PROVIDER RESPONSE ARCHIVE")[0];
        if (!archive?.trim()) throw new Error("The database baseline lacks the provider archive upgrade.");
        await client.query(archive);
      }
      const sync = await client.query("SELECT to_regclass('public.browser_weather_captures') IS NOT NULL AS installed");
      if (!sync.rows[0].installed) {
        const upgrade = sql.split("-- BEGIN BROWSER WEATHER SYNC")[1]?.split("-- END BROWSER WEATHER SYNC")[0];
        if (!upgrade?.trim()) throw new Error("The database baseline lacks the browser archive sync upgrade.");
        await client.query(upgrade);
      }
      const calendar = await client.query("SELECT to_regclass('public.personal_calendar_events') IS NOT NULL AS installed");
      if (!calendar.rows[0].installed) {
        const upgrade = sql.split("-- BEGIN PERSONAL CALENDAR EVENTS")[1]?.split("-- END PERSONAL CALENDAR EVENTS")[0];
        if (!upgrade?.trim()) throw new Error("The database baseline lacks the personal calendar upgrade.");
        await client.query(upgrade);
      }
      const rangeCoverage = await ensureRangeCoverage(client);
      const dailyIndex = await ensureDailyWeatherIndex(client);
      const structuredArchive = await ensureStructuredArchive(client);
      const surfSamples = await ensureSurfSamples(client);
      const homeSnapshots=await ensureHomeWeatherSnapshots(client);
      await client.query("COMMIT");
      return homeSnapshots || surfSamples || structuredArchive || dailyIndex || rangeCoverage || !installed || !sync.rows[0].installed || !calendar.rows[0].installed;
    }
    const used =
      await client.query(`SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
      OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS used`);
    if (used.rows[0].used)
      throw new Error(
        "Refusing to initialize a non-empty database without the Regardless baseline marker. Use a dedicated empty database.",
      );
    await client.query(sql);
    await ensureRangeCoverage(client);
    await ensureDailyWeatherIndex(client);
    await ensureStructuredArchive(client);
    await ensureSurfSamples(client);
    await ensureHomeWeatherSnapshots(client);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error?.code === "ECONNREFUSED" || error?.code === "28P01" || error?.code === "ENOTFOUND")
      throw new Error("Could not connect to PostgreSQL. Check DATABASE_URL and local database access.", { cause: error });
    if (error instanceof Error && /^Refusing|^The database baseline/.test(error.message)) throw error;
    throw new Error("Archive initialization failed. Check PostgreSQL and use version 15 or newer.", { cause: error });
  } finally {
    await client.end().catch(() => {});
  }
}

