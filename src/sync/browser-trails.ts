import { browserTrailPort } from "../browser/sports-routes.js";
import { localPersonal } from "../browser/personal-store.js";
import { isReceiptId, receiptPageSize, type Cursor, type ReceiptIndex, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint, decodeReceiptIndex } from "./browser-sync.js";
import { decodeTrailReplica, trailSyncRoute, trailWireLimit, type TrailReplica, type TrailResult } from "./trails.js";

const statuses = ["inserted", "updated", "exists", "conflict"] as const;
type TrailPort = {
  list(after: Cursor): Promise<ReceiptIndex>;
  read(id: string): Promise<TrailReplica | null>;
  accept(copy: TrailReplica): Promise<TrailResult>;
};
async function transfer(source: TrailPort, target: TrailPort, signal?: AbortSignal) {
  const result = { inserted: 0, updated: 0, exists: 0, conflict: 0, retained: 0 };
  let cursor: Cursor = null;
  do {
    signal?.throwIfAborted();
    const page: ReceiptIndex = await source.list(cursor);
    if (!page || !Array.isArray(page.ids) || page.ids.length > receiptPageSize || page.ids.some((id, i) =>
      !isReceiptId(id) || ((i ? page.ids[i-1] : cursor) ?? "") >= id)
      || (page.after !== null && (!page.ids.length || page.after !== page.ids.at(-1))))
      throw new Error("The trail archive returned an invalid page.");
    for (const id of page.ids) {
      signal?.throwIfAborted();
      const copy = await source.read(id);
      if (!copy || copy.report.id !== id) throw new Error("A listed trail report was missing.");
      result[await target.accept(copy)]++;
    }
    cursor = page.after;
  } while (cursor);
  return result;
}

export async function syncTrails(host: string, token: string, mode: SyncMode, profile: string, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  const profiles = await localPersonal.profiles();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !profiles.profiles.some(item => item.id === profile))
    throw new Error("Choose the paired profile and enter its private sync token.");
  const request = syncClient(syncEndpoint(host, trailSyncRoute), token, trailWireLimit, signal);
  const query = (p: Record<string, string> = {}) => new URLSearchParams({ profile, ...p });
  const check = await request(query({ check: "1" }));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check?.profile !== profile || (up && check?.upload !== true) || (down && check?.download !== true))
    throw new Error("That profile and direction aren’t enabled on the host.");
  const local: TrailPort = browserTrailPort(profile);
  const remote: TrailPort = {
    list: async after => decodeReceiptIndex(await request(query(after ? { after } : {}))),
    read: async id => decodeTrailReplica(await request(query({ id }))),
    accept: async copy => {
      const response = await request(query(), JSON.stringify({ ...copy, version: 1 }));
      const result = statuses.find(value => value === response?.result);
      if (!result) throw new Error("The host didn’t acknowledge the trail report.");
      return result;
    },
  };
  return {
    downloaded: down ? await transfer(remote, local, signal) : null,
    uploaded: up ? await transfer(local, remote, signal) : null,
  };
}
