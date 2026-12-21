import { browserRasterPort } from "../browser/raster-archive.js";
import { isReceiptId, receiptPageSize, type Cursor, type ReceiptIndex, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint, decodeReceiptIndex } from "./browser-sync.js";
import { decodeRasterCopy, rasterArchiveOwner, rasterSyncRoute, rasterWireLimit, type RasterSyncResult } from "./raster.js";

async function transfer(
  list: (after: Cursor) => Promise<ReceiptIndex>, read: (id: string) => Promise<unknown>,
  accept: (wire: unknown, id: string) => Promise<RasterSyncResult>, signal?: AbortSignal,
) {
  let after: Cursor = null;
  const stats = { inserted: 0, exists: 0, conflict: 0 };
  do {
    signal?.throwIfAborted();
    const page: ReceiptIndex = await list(after);
    if (!page || !Array.isArray(page.ids) || page.ids.length > receiptPageSize || page.ids.some((id, index) =>
      !isReceiptId(id) || ((index ? page.ids[index - 1] : after) ?? "") >= id)
      || (page.after !== null && (!page.ids.length || page.after !== page.ids.at(-1))))
      throw new Error("The imagery archive returned an invalid page.");
    for (const id of page.ids) {
      signal?.throwIfAborted();
      const row = await read(id);
      if (!row) throw new Error("A listed imagery frame was missing.");
      stats[await accept(row, id)]++;
    }
    after = page.after;
  } while (after);
  return stats;
}

export async function syncRaster(host: string, token: string, mode: SyncMode, profile: string, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (profile !== rasterArchiveOwner || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Choose the primary profile and enter its private sync token.");
  const request = syncClient(syncEndpoint(host, rasterSyncRoute), token, rasterWireLimit, signal);
  const query = (extra: Record<string, string> = {}) => new URLSearchParams({ profile, ...extra });
  const check = await request(query({ check: "1" }));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check?.profile !== profile || (up && check?.upload !== true) || (down && check?.download !== true))
    throw new Error("Imagery sync is not enabled for this profile and direction.");
  // Push first so two-way does not immediately send every freshly downloaded frame back to its source.
  const uploaded = up ? await transfer(after => browserRasterPort.list(after), id => browserRasterPort.read(id), async wire => {
    const reply = await request(query(), JSON.stringify(wire));
    if (reply?.result !== "inserted" && reply?.result !== "exists" && reply?.result !== "conflict")
      throw new Error("The host did not acknowledge the imagery frame.");
    return reply.result;
  }, signal) : null;
  const downloaded = down ? await transfer(
    async after => decodeReceiptIndex(await request(query(after ? { after } : {}))),
    id => request(query({ id })),
    async (wire, id) => {
      const { frame, bytes, mime } = await decodeRasterCopy(wire);
      if (frame.id !== id) throw new Error("The host returned a different imagery frame.");
      return browserRasterPort.accept(frame, bytes, mime);
    },
    signal,
  ) : null;
  return { uploaded, downloaded };
}
