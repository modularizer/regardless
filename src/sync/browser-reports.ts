import { browserReportCheckinPort } from "../browser/reports-checkins.js";
import { localPersonal } from "../browser/personal-store.js";
import { isReceiptId, receiptPageSize, type Cursor, type ReceiptIndex, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint, decodeReceiptIndex } from "./browser-sync.js";
import { checkinSyncRoute, reportSyncRoute, reportCheckinWireLimit, type ReportKind, type ReportCheckinResult } from "./reports.js";

const results = ["inserted","updated","exists","retained","conflict"] as const;
type Port = { list(after: Cursor): Promise<ReceiptIndex>; read(id: string): Promise<unknown>; accept(copy: unknown): Promise<ReportCheckinResult> };
export async function syncReportCheckins(host: string, token: string, mode: SyncMode, profile: string,
  kind: ReportKind, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !(await localPersonal.profiles()).profiles.some(entry => entry.id === profile))
    throw new Error("Choose the paired profile and enter its private sync token.");
  const request = syncClient(syncEndpoint(host, kind === "report" ? reportSyncRoute : checkinSyncRoute),token,reportCheckinWireLimit,signal);
  const query = (params: Record<string,string> = {}) => new URLSearchParams({ profile, ...params });
  const check = await request(query({check:"1"}));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check?.profile !== profile || (up && check?.upload !== true) || (down && check?.download !== true))
    throw new Error("That profile and direction aren’t enabled on the host.");
  const local = browserReportCheckinPort(profile,kind);
  const remote: Port = {
    list: async after => decodeReceiptIndex(await request(query(after ? { after } : {}))),
    read: id => request(query({ id })),
    accept: async copy => {
      const response = await request(query(), JSON.stringify(copy));
      const result = results.find(value => value === response?.result);
      if (!result) throw new Error("The host did not acknowledge the record.");
      return result;
    },
  };
  async function run(source: Port, target: Port) {
    const counts = { inserted:0, updated:0, exists:0, retained:0, conflict:0 };
    let after: Cursor = null;
    do {
      signal?.throwIfAborted();
      const page: ReceiptIndex = await source.list(after);
      if (!page || !Array.isArray(page.ids) || page.ids.length > receiptPageSize ||
          page.ids.some((id,i) => !isReceiptId(id) || ((i ? page.ids[i-1] : after) ?? "") >= id) ||
          (page.after !== null && (!page.ids.length || page.after !== page.ids.at(-1))))
        throw new Error("The report or check-in archive returned an invalid page.");
      for (const id of page.ids) {
        signal?.throwIfAborted();
        const copy = await source.read(id);
        if (!copy || typeof copy !== "object" || !("id" in copy) || copy.id !== id)
          throw new Error("A listed record was missing.");
        counts[await target.accept(copy)]++;
      }
      after = page.after;
    } while (after);
    return counts;
  }
  return { downloaded: down ? await run(remote,local) : null, uploaded: up ? await run(local,remote) : null };
}
