/** Give each test run its own migrated PostgreSQL database, so runs are repeatable and never write to the named one. */
import { randomBytes } from "node:crypto";
import pg from "pg";
import { initializeArchive } from "./scripts/init-db.mjs";

const variable = "RASTER_TEST_DATABASE_URL";

async function administer(connectionString: string, statement: string): Promise<void> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

export default async function setup(): Promise<(() => Promise<void>) | undefined> {
  const server = process.env[variable];
  if (!server) return undefined;
  const name = "regardless_test_" + randomBytes(6).toString("hex");
  const url = new URL(server);
  url.pathname = "/" + name;
  const drop = () => administer(server, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await administer(server, `CREATE DATABASE ${name}`);
  try {
    await initializeArchive(url.href);
  } catch (error) {
    await drop();
    throw error;
  }
  process.env[variable] = url.href;
  return async () => {
    process.env[variable] = server;
    await drop();
  };
}
