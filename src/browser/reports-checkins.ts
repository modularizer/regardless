/** Private on-device report and check-in records. No background scheduling or network writes. */
import {
  CheckinError, checkCheckinDate, checkinMatches, checkinOutput, finishCheckinChange,
  parseCheckin, parseCheckinFromLocalTime, parseFinishCheckin, type CheckinRow,
} from "../answer-tools/checkins-domain.js";
import { AppearanceError, parseThemeAgainst } from "../answer-tools/appearance-domain.js";
import { CustomReportError, parseReportSpec, parseReportSubmission, type ReportRules } from "../answer-tools/custom-report-domain.js";
import { WeatherLogError } from "../personal-weather/log-domain.js";
import { isProfileId, primaryProfileId } from "../storage/household-domain.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { localPersonal } from "./personal-store.js";
import { receiptPageSize, type Cursor } from "../sync/archive-sync.js";
import { compareCheckin, compareReport, decodeCheckinReplica, decodeReportReplica, encodeCheckin, type ReportKind } from "../sync/reports.js";

const databaseName = "regardless-browser-reports";
const reportStore = "reports", checkinStore = "checkins";
const dbKey = ["owner", "id"];
let connection: Promise<IDBDatabase> | undefined;
let catalog: Promise<ReportRules> | undefined;
type CheckinRecord = CheckinRow & { owner: string; openDue?: string };
type ReportRecord = ReturnType<typeof parseReportSubmission> & { owner: string; createdAt: string; newest: number };

function openDatabase() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(databaseName, 1);
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("Close another Regardless tab and retry.")); };
    req.onupgradeneeded = () => {
      req.result.createObjectStore(reportStore, { keyPath: dbKey }).createIndex("byOwner", ["owner", "newest", "id"]);
      req.result.createObjectStore(checkinStore, { keyPath: dbKey }).createIndex("byOwner", ["owner", "openDue", "id"]);
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => { req.result.close(); connection = undefined; };
      resolve(req.result);
    };
  }).catch(error => { connection = undefined; throw error; });
}

async function transact<T>(name: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>) {
  const tx = (await openDatabase()).transaction(name, mode);
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("This transaction was not committed."));
  });
  void committed.catch(() => {});
  try {
    const result = await run(tx.objectStore(name));
    await committed;
    return result;
  } catch (error) {
    try { tx.abort(); } catch (abort) {
      if (!(abort instanceof DOMException) || abort.name !== "InvalidStateError") throw abort;
    }
    await committed.catch(() => {});
    throw error;
  }
}
function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function ownerRange(owner: string) {
  return IDBKeyRange.bound([owner], [owner, []], false, true);
}
async function ownerOf(request: Request) {
  const owner = request.headers.get("x-regardless-profile") ?? primaryProfileId;
  if (!isProfileId(owner)) throw new CheckinError("Choose a valid household profile.");
  if (owner !== primaryProfileId && !(await localPersonal.profiles()).profiles.some(profile => profile.id === owner))
    throw new CheckinError("That household profile is not available.", 404);
  return owner;
}

function assetRules() {
  return catalog ??= (async () => {
    const get = async (path: string, limit: number): Promise<Record<string, unknown>> => {
      const response = await fetch(new URL(path, location.href), { redirect: "error" });
      if (!response.ok || !response.body) throw new Error("Could not open bundled report assets.");
      const value = JSON.parse(new TextDecoder().decode(await boundedBytes(response.body, limit)));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Malformed bundled report assets.");
      return Object.fromEntries(Object.entries(value));
    };
    const [art, themes] = await Promise.all([get("./report-art/index.json", 2_000_000), get("./report-art/themes.json", 128_000)]);
    const ids = (items: unknown) => {
      if (!Array.isArray(items) || !items.length) throw new Error("Malformed bundled report assets.");
      return new Set(items.flatMap((item: unknown) => item && typeof item === "object" &&
        "id" in item && typeof item.id === "string" ? [item.id] : []));
    };
    const presets = ids(themes.themes);
    return { iconIds: ids(art.icons), illustrationIds: ids(art.illustrations),
      parseTheme: (input: unknown) => parseThemeAgainst(input, id => presets.has(id)) };
  })().catch(error => { catalog = undefined; throw error; });
}

const reportOutput = ({ id, spec, values, createdAt }: ReportRecord) => ({ id, spec, values, createdAt });
async function saveReport(owner: string, input: unknown) {
  const data = parseReportSubmission(input, await assetRules());
  return transact(reportStore, "readwrite", async store => {
    const prior: ReportRecord | undefined = await read(store.get([owner, data.id]));
    if (prior) {
      if (JSON.stringify(prior.spec) !== JSON.stringify(data.spec) || JSON.stringify(prior.values) !== JSON.stringify(data.values))
        throw new CustomReportError("This report ID already holds different answers.", 409);
      return reportOutput(prior);
    }
    const now = new Date();
    const next = { ...data, owner, createdAt: now.toISOString(), newest: -Number(now) };
    await read(store.add(next));
    return reportOutput(next);
  });
}
async function listReports(owner: string) {
  const rows: ReportRecord[] = await transact(reportStore, "readonly", store =>
    read(store.index("byOwner").getAll(ownerRange(owner), 100)));
  return rows.map(reportOutput);
}
async function saveCheckin(owner: string, input: unknown) {
  const now = new Date();
  const data = parseCheckin(parseCheckinFromLocalTime(input));
  return transact(checkinStore, "readwrite", async store => {
    const key = [owner, data.id];
    const prior: CheckinRecord | undefined = await read(store.get(key));
    if (prior) {
      checkinMatches(prior, data);
      return prior.completed_at ? null : checkinOutput(prior, now);
    }
    checkCheckinDate(data.dueAt, now);
    if (await read(store.index("byOwner").count(ownerRange(owner))) >= 200)
      throw new CheckinError("Finish a check-in before adding another.", 409);
    const next: CheckinRecord = {
      owner, id: data.id, label: data.label, timezone: data.timezone, repeat: data.repeat,
      due_at: data.dueAt, first_at: data.dueAt, revision: 1, completed_at: null, openDue: data.dueAt.toISOString(),
    };
    await read(store.add(next));
    return checkinOutput(next, now);
  });
}
async function listCheckins(owner: string) {
  const rows: CheckinRecord[] = await transact(checkinStore, "readonly", store =>
    read(store.index("byOwner").getAll(ownerRange(owner), 200)));
  const now = new Date();
  return rows.map(row => checkinOutput(row, now));
}
async function finishCheckin(owner: string, input: unknown) {
  const { id, dueAt } = parseFinishCheckin(input), now = new Date();
  return transact(checkinStore, "readwrite", async store => {
    const row: CheckinRecord | undefined = await read(store.get([owner, id]));
    if (!row) throw new CheckinError("Check-in not found.", 404);
    if (row.completed_at) return { completed: true };
    const next = finishCheckinChange(row, dueAt, now);
    if (!next) return checkinOutput(row, now);
    await read(store.put({ ...next, owner, openDue: next.completed_at ? undefined : next.due_at.toISOString() }));
    return next.completed_at ? { completed: true } : checkinOutput(next, now);
  });
}

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function handleBrowserReports(route: string, request: Request): Promise<Response | undefined> {
  const readOnly = route === "customReports" || route === "askCheckins";
  if (!readOnly && !["previewCustomReport", "saveCustomReport", "saveAskCheckin", "finishAskCheckin"].includes(route)) return;
  if (request.method !== (readOnly ? "GET" : "POST")) return json({ error: "That method is not supported." }, 405);
  try {
    request.signal.throwIfAborted();
    if (!readOnly && request.headers.get("x-regardless-local") !== "1")
      return json({ error: "Only the local dashboard can use this action." }, 403);
    const owner = await ownerOf(request);
    if (readOnly) return json(route === "customReports" ? await listReports(owner) : await listCheckins(owner));
    if (!request.body || request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return json({ error: "Expected JSON." }, 415);
    let input: unknown;
    try { input = JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 128_000))); }
    catch { return json({ error: "The report or check-in is too large or is not valid JSON." }, 400); }
    request.signal.throwIfAborted();
    if (route === "previewCustomReport") return json({ spec: parseReportSpec(input, await assetRules()) });
    if (route === "saveCustomReport") return json(await saveReport(owner, input), 201);
    if (route === "saveAskCheckin") return json(await saveCheckin(owner, input), 201);
    return json(await finishCheckin(owner, input));
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof CustomReportError || error instanceof CheckinError || error instanceof WeatherLogError || error instanceof AppearanceError)
      return json({ error: error.message }, error.status);
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      return json({ error: "Device storage is full. Nothing was saved." }, 507);
    return json({ error: "The browser report or check-in archive is unavailable." }, 503);
  }
}

/** Paired devices transfer committed records, including completed check-ins as tombstones. */
export function browserReportCheckinPort(owner: string, kind: ReportKind) {
  const name = kind === "report" ? reportStore : checkinStore;
  return {
    list: async (after: Cursor) => transact(name, "readonly", store => new Promise<{ids: string[]; after: Cursor}>((resolve, reject) => {
      const range = IDBKeyRange.bound(after ? [owner, after] : [owner], [owner, []], true, true);
      const request = store.openKeyCursor(range);
      const ids: string[] = [];
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || ids.length >= receiptPageSize) {
          resolve({ ids, after: cursor ? ids.at(-1) ?? null : null });
          return;
        }
        ids.push((cursor.key as [string, string])[1]);
        cursor.continue();
      };
    })),
    read: async (id: string) => transact(name, "readonly", async store => {
      const copy = await read(store.get([owner,id]));
      return !copy ? null : kind === "report" ? { ...reportOutput(copy), version: 1 } : encodeCheckin(copy);
    }),
    accept: async (input: unknown) => {
      if (kind === "report") {
        const next = decodeReportReplica(input, await assetRules());
        return transact(name, "readwrite", async store => {
          const current: ReportRecord | undefined = await read(store.get([owner,next.id]));
          const result = compareReport(current ? reportOutput(current) : null, next);
          if (result === "inserted") await read(store.add({ ...next, owner, newest: -Date.parse(next.createdAt) }));
          return result;
        });
      }
      const next = decodeCheckinReplica(input);
      return transact(name, "readwrite", async store => {
        const current: CheckinRecord | undefined = await read(store.get([owner,next.id]));
        const result = compareCheckin(current ?? null, next);
        if (result === "inserted" && !next.completed_at && await read(store.index("byOwner").count(ownerRange(owner))) >= 200)
          return "conflict";
        if (result === "inserted" || result === "updated")
          await read(store.put({ ...next, owner, openDue: next.completed_at ? undefined : next.due_at.toISOString() }));
        return result;
      });
    },
  };
}
