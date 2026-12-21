import {
  dailySqlUnavailable,
  type DailyWeatherSqlClient,
  type DailyWeatherSqlDatabase,
} from "../weather/daily-weather-sql-port.js";

type Result = { rows: Record<string, unknown>[]; rowCount?: number };
type Reply = { id: number; result?: Result; code?: string };
type Pending = { resolve: (value: Result) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

let endpoint: URL | undefined;
let worker: Worker | undefined;
let pending: Pending | undefined;
let sequence = 0;
let tail: Promise<unknown> = Promise.resolve();
const unavailable = () => Object.assign(new Error("Browser SQL is unavailable."), { code: dailySqlUnavailable });

export function configureBrowserWeatherSql(url: URL) {
  endpoint = url;
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  if (pending) {
    clearTimeout(pending.timer);
    pending.reject(unavailable());
    pending = undefined;
  }
}

function openWorker() {
  if (worker) return worker;
  if (!endpoint) throw unavailable();
  try {
    const open = new Worker(endpoint, { type: "module", name: "Regardless daily weather SQL" });
    worker = open;
    const fail = () => {
      if (worker === open) stopWorker();
    };
    open.onerror = fail;
    open.onmessageerror = fail;
    open.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (worker !== open || !pending || data?.id !== sequence) return;
      const { resolve, reject, timer } = pending;
      pending = undefined;
      clearTimeout(timer);
      if (data.result) resolve(data.result);
      else reject(Object.assign(new Error("Browser weather query failed."), { code: data.code }));
    };
    return open;
  } catch {
    throw unavailable();
  }
}

const client: DailyWeatherSqlClient = {
  async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
    const active = openWorker();
    const id = ++sequence;
    const result = await new Promise<Result>((resolve, reject) => {
      pending = { resolve, reject, timer: setTimeout(stopWorker, 45_000) };
      try {
        active.postMessage({ id, statement, values });
      } catch {
        stopWorker();
      }
    });
    return { ...result, rows: result.rows as T[] };
  },
};
function serial<T>(work: () => Promise<T>): Promise<T> {
  const result = tail.then(work);
  tail = result.catch(() => {});
  return result;
}

const adapter: DailyWeatherSqlDatabase = {
  pool: { query: (statement, values) => serial(() => client.query(statement, values)) },
  transaction: (work) =>
    serial(async () => {
      await client.query("BEGIN");
      try {
        const result = await work(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        // Keep the original failure. An interrupted connection has already lost its in-memory index.
        if (worker) await client.query("ROLLBACK").catch(stopWorker);
        throw error;
      }
    }),
};

export function dailyWeatherDatabase() {
  return adapter;
}
