import { PGlite } from "@electric-sql/pglite";
import { dailySqlUnavailable } from "../weather/daily-weather-sql-port.js";

declare const __DAILY_WEATHER_SCHEMA__: string;
const scope = self as unknown as {
  location: Location;
  postMessage(data: unknown): void;
  onmessage: ((event: MessageEvent<{ id: number; statement: string; values: unknown[] }>) => void) | null;
};

async function file(name: string) {
  const response = await fetch(new URL(name, scope.location.href));
  if (!response.ok) throw new Error("Browser SQL asset is missing.");
  return response;
}

let database: Promise<PGlite> | undefined;
async function init() {
  const [pgliteWasmModule, initdbWasmModule, fsBundle] = await Promise.all([
    file("pglite.wasm").then(async (response) => WebAssembly.compile(await response.arrayBuffer())),
    file("initdb.wasm").then(async (response) => WebAssembly.compile(await response.arrayBuffer())),
    file("pglite.data").then((response) => response.blob()),
  ]);
  const db = await PGlite.create({ pgliteWasmModule, initdbWasmModule, fsBundle });
  await db.exec(__DAILY_WEATHER_SCHEMA__);
  return db;
}

scope.onmessage = async ({ data: { id, statement, values } }) => {
  let db: PGlite;
  try {
    database ??= init();
    db = await database;
  } catch {
    scope.postMessage({ id, code: dailySqlUnavailable });
    return;
  }
  try {
    const { rows, affectedRows, rowCount } = await db.query(statement, values);
    scope.postMessage({ id, result: { rows, rowCount: rowCount ?? affectedRows } });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
    scope.postMessage({ id, code });
  }
};
