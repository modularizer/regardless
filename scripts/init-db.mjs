/** Install the single database schema. Never drop or reset data. */
import { readFile } from "node:fs/promises";
import pg from "pg";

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
      await client.query("COMMIT");
      return false;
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
