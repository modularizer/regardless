import { localPersonal } from "../browser/personal-store.js";
import type { EntryRow } from "../personal-weather/log-domain.js";
import { isProfileId } from "../storage/household-domain.js";
import { isReceiptId, receiptPageSize, type Cursor, type ReceiptIndex, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint, decodeReceiptIndex } from "./browser-sync.js";
import { decodePersonalLog, encodePersonalLog, personalLogSyncRoute, personalLogWireLimit } from "./personal-log.js";

type Result = "inserted" | "exists" | "conflict";
type LogPort = {
  list(after: Cursor): Promise<ReceiptIndex>;
  read(id: string): Promise<EntryRow | null>;
  accept(row: EntryRow): Promise<Result>;
};
export async function transferPersonalLog(source: LogPort, target: LogPort, signal?: AbortSignal) {
  const counts = { inserted: 0, exists: 0, conflict: 0 };
  let after: Cursor = null;
  do {
    signal?.throwIfAborted();
    const page: ReceiptIndex = await source.list(after);
    if (!page || !Array.isArray(page.ids) || page.ids.length > receiptPageSize ||
      page.ids.some((id, i) => !isReceiptId(id) || ((i ? page.ids[i-1] : after) ?? "") >= id) ||
      (page.after !== null && (!page.ids.length || page.after !== page.ids.at(-1))))
      throw new Error("The log returned an invalid page.");
    for (const id of page.ids) {
      signal?.throwIfAborted();
      const entry = await source.read(id);
      if (entry?.id !== id) throw new Error("A listed personal entry was missing.");
      counts[await target.accept(entry)]++;
    }
    after = page.after;
  } while (after !== null);
  return counts;
}

export async function syncPrivateLog(host: string, token: string, mode: SyncMode, profile: string, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !isProfileId(profile)) throw new Error("Choose the paired profile and enter its private sync token.");
  // Host pairing is checked before any upload, so a typo cannot send another household member's notes.
  const request = syncClient(syncEndpoint(host, personalLogSyncRoute), token, personalLogWireLimit, signal);
  const query = (params: Record<string,string> = {}) => new URLSearchParams({ profile, ...params });
  const check = await request(query({ check: "1" }));
  if (check?.profile !== profile || ((mode === "both" || mode === "upload") && check?.upload !== true)
    || ((mode === "both" || mode === "download") && check?.download !== true))
    throw new Error("That profile and direction are not enabled on the host.");
  const local: LogPort = {
    list: after => localPersonal.listSyncEntries(profile, after),
    read: id => localPersonal.syncEntry(profile, id),
    accept: row => localPersonal.acceptSyncedLog(profile, row),
  };
  const server: LogPort = {
    list: async after => decodeReceiptIndex(await request(query(after ? { after } : {}))),
    read: async id => decodePersonalLog(await request(query({ id }))),
    accept: async row => {
      const response = await request(query(), JSON.stringify(encodePersonalLog(row)));
      const result = response?.result;
      if (result !== "inserted" && result !== "exists" && result !== "conflict") throw new Error("The host did not acknowledge the personal log.");
      return result;
    },
  };
  return {
    downloaded: mode === "both" || mode === "download" ? await transferPersonalLog(server, local, signal) : null,
    uploaded: mode === "both" || mode === "upload" ? await transferPersonalLog(local, server, signal) : null,
  };
}
