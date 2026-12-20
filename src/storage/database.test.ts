/** A lost PostgreSQL connection must fail the affected work, never the whole process. */
import { describe, expect, it } from "vitest";
import { Database } from "./database.js";

const unused = "postgres://nobody@127.0.0.1:1/none";
describe("database connection loss", () => {
  it("handles an idle pool connection error instead of throwing an unhandled error event", async () => {
    const db = new Database(unused);
    try {
      expect(() => db.pool.emit("error", new Error("terminating connection"))).not.toThrow();
    } finally {
      await db.close();
    }
  });
});

const url = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!url)("database connection loss in PostgreSQL", () => {
  it("recovers after the server closes an idle connection", async () => {
    const db = new Database(url ?? ""),
      admin = new Database(url ?? "");
    try {
      const pid = (await db.pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      await admin.pool.query("SELECT pg_terminate_backend($1, 2000)", [pid]);
      await expect.poll(() => db.pool.totalCount).toBe(0);
      expect((await db.pool.query<{ ok: number }>("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
    } finally {
      await db.close();
      await admin.close();
    }
  });

  it("rejects only the interrupted transaction and discards its connection", async () => {
    const db = new Database(url ?? ""),
      admin = new Database(url ?? "");
    try {
      await expect(
        db.transaction(async (client) => {
          const pid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
          await admin.pool.query("SELECT pg_terminate_backend($1, 2000)", [pid]);
          await client.query("SELECT 1");
        }),
      ).rejects.toThrow();
      expect(db.pool.totalCount).toBe(0);
      expect(await db.transaction(async (client) => (await client.query<{ ok: number }>("SELECT 1 AS ok")).rows)).toEqual([{ ok: 1 }]);
    } finally {
      await db.close();
      await admin.close();
    }
  });
});
