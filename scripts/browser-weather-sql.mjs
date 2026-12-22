/** Ship the Postgres engine separately; opening a forecast does not fetch its WASM. */
import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export function dailyWeatherSchema(migration, standalone = false) {
  const start = migration.indexOf("CREATE TABLE IF NOT EXISTS weather_day_blocks (");
  const end = standalone ? migration.length : migration.indexOf("-- Rebuildable per-value index.", start);
  if (start < 0 || end <= start) throw new Error("The shared PostgreSQL daily index schema was not found.");
  const schema = migration.slice(start, end);
  if (!schema.includes("CREATE TABLE IF NOT EXISTS weather_day_readings") || !schema.includes("VIEW weather_daily_history")) {
    throw new Error("The PostgreSQL daily index schema is incomplete.");
  }
  return schema;
}

export async function emitBrowserWeatherSql(root, output) {
  const folder = "local-weather-sql";
  const dist = join(root, "node_modules/@electric-sql/pglite/dist");
  const split = await readFile(join(root, "db/migrations/0003_daily_weather_index.sql"), "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const migration = split ?? await readFile(join(root, "db/migrations/0001_initial.sql"), "utf8");
  const lazy = ["pglite.wasm", "initdb.wasm", "pglite.data"];
  await mkdir(join(output, folder), { recursive: true });
  for (const asset of lazy) await copyFile(join(dist, asset), join(output, folder, asset));
  await build({
    absWorkingDir: root,
    entryPoints: [join(root, "src/browser/daily-weather-sql-worker.ts")],
    outfile: join(output, folder, "worker.js"),
    bundle: true,
    format: "esm",
    // PGlite imports this only on its Node platform branch.
    external: ["node:module"],
    platform: "browser",
    target: "es2022",
    minify: true,
    define: { __DAILY_WEATHER_SCHEMA__: JSON.stringify(dailyWeatherSchema(migration, split !== null)) },
  });
  return [folder + "/worker.js", ...lazy.map((asset) => folder + "/" + asset)];
}
