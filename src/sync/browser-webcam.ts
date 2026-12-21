import { browserWebcamPort } from "../browser/webcam-routes.js";
import { isReceiptId, receiptPageSize, type Cursor, type ReceiptIndex, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint, decodeReceiptIndex } from "./browser-sync.js";
import { decodeWebcamCopy, webcamArchiveOwner, webcamSyncRoute, webcamWireLimit, type WebcamCopy, type WebcamSyncResult } from "./webcam.js";

const statuses = ["inserted","updated","exists","conflict"] as const;
type Port = {
  list(after: Cursor): Promise<ReceiptIndex>;
  read(id: string): Promise<WebcamCopy | null>;
  accept(copy: WebcamCopy): Promise<WebcamSyncResult>;
};
async function transfer(source: Port, target: Port, signal?: AbortSignal) {
  const stats = { inserted: 0, updated: 0, exists: 0, conflict: 0, retained: 0 };
  let cursor: Cursor = null;
  do {
    signal?.throwIfAborted();
    const page: ReceiptIndex = await source.list(cursor);
    if (!page || !Array.isArray(page.ids) || page.ids.length > receiptPageSize || page.ids.some((id,i) =>
      !isReceiptId(id) || ((i ? page.ids[i - 1] : cursor) ?? "") >= id)
      || (page.after !== null && (!page.ids.length || page.after !== page.ids.at(-1))))
      throw new Error("The camera archive returned an invalid page.");
    for (const id of page.ids) {
      signal?.throwIfAborted();
      const copy = await source.read(id);
      if (!copy || copy.frame.id !== id) throw new Error("A listed webcam frame was missing.");
      stats[await target.accept(copy)]++;
    }
    cursor = page.after;
  } while (cursor);
  return stats;
}
export async function syncWebcam(host: string, token: string, mode: SyncMode, profile: string, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (profile !== webcamArchiveOwner || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Choose the primary profile and enter its private sync token.");
  const request = syncClient(syncEndpoint(host, webcamSyncRoute), token, webcamWireLimit, signal);
  const query = (p: Record<string,string> = {}) => new URLSearchParams({ profile, ...p });
  const check = await request(query({ check: "1" }));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check?.profile !== profile || (up && check?.upload !== true) || (down && check?.download !== true))
    throw new Error("Camera sync is not enabled for this profile and direction.");
  const server: Port = {
    list: async after => decodeReceiptIndex(await request(query(after ? { after } : {}))),
    read: async id => decodeWebcamCopy(await request(query({ id }))),
    accept: async copy => {
      const reply = await request(query(), JSON.stringify({ version: 1, ...copy }));
      const status = statuses.find(x => x === reply?.result);
      if (!status) throw new Error("The host did not acknowledge the webcam frame.");
      return status;
    },
  };
  return {
    downloaded: down ? await transfer(server,browserWebcamPort,signal) : null,
    uploaded: up ? await transfer(browserWebcamPort,server,signal) : null,
  };
}
