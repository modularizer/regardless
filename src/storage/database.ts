/** Shared PostgreSQL connection and transactional boundary. */
import pg from "pg";
import type { PoolClient } from "pg";

export type DatabaseClient = Pick<PoolClient, "query">;

export class Database {
  readonly pool: pg.Pool;
  constructor(connectionString: string) {
    if (!connectionString) throw new Error("DATABASE_URL is required");
    this.pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
    // Without a listener, PostgreSQL restarting would end the process. The pool already discarded this client.
    this.pool.on("error", (error) => {
      console.error("PostgreSQL closed an idle connection", "code" in error ? error.code : error.name);
    });
  }

  async transaction<T>(work: (client: DatabaseClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    // The pool only listens while a client is idle. The interrupted or next query rejects to the caller.
    const lost = () => {
      broken = true;
    };
    client.on("error", lost);
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true; /* preserve original failure */
      }
      throw error;
    } finally {
      client.off("error", lost);
      // Never reuse a connection whose transaction state is unknown.
      client.release(broken);
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
