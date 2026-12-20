import { localPersonal } from "../browser/personal-store.js";
import { contentSha256 } from "../storage/content-sha.js";
import { isProfileId } from "../storage/household-domain.js";
import { isReceiptId, receiptPageSize, type SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint } from "./browser-sync.js";
import { decodeWardrobe, wardrobeBase, wardrobeDigest, wardrobeSyncRoute, wardrobeWireLimit, type WardrobeApply, type WardrobeCopy } from "./wardrobe.js";

const resultKeys = ["inserted", "updated", "exists", "retained", "conflict"] as const;
const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
const counts = () => ({ inserted: 0, updated: 0, exists: 0, retained: 0, conflict: 0 });

export async function syncWardrobe(host: string, token: string, mode: SyncMode, profile: string, signal?: AbortSignal) {
  if (mode === "off") return { uploaded: null, downloaded: null };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !isProfileId(profile))
    throw new Error("Choose the paired profile and enter its private sync token.");
  const endpoint = syncEndpoint(host, wardrobeSyncRoute);
  const request = syncClient(endpoint, token, wardrobeWireLimit, signal);
  const query = (params: Record<string, string> = {}) => new URLSearchParams({ profile, ...params });
  const check = record(await request(query({ check: "1" })));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check.profile !== profile || (up && check.upload !== true) || (down && check.download !== true))
    throw new Error("That profile and direction are not enabled on the host.");

  // Separate pairs, even when one hosted origin changes which profile a key can access.
  const key = "regardless:wardrobe-sync:" + await contentSha256(endpoint.origin + "|" + profile + "|" + token);
  let bases: Record<string, unknown>;
  try { bases = record(JSON.parse(localStorage.getItem(key) ?? "{}")); }
  catch { bases = {}; }
  const base = (id: string) => typeof bases[id] === "string" && wardrobeBase.test(bases[id]) ? bases[id] : null;
  function remember(id: string, hash: string) {
    bases[id] = hash;
    if (Object.keys(bases).length > 600) bases = Object.fromEntries(Object.entries(bases).slice(-400));
    try { localStorage.setItem(key, JSON.stringify(bases)); } catch { /* no shared ancestor after a reload: fail closed on edits */ }
  }

  async function run(direction: "up" | "down") {
    const totals = counts();
    let after: string | null = null, seen = 0;
    do {
      signal?.throwIfAborted();
      const page = record(direction === "up" ? await localPersonal.listWardrobeSync(profile, after)
        : await request(query(after ? { after } : {})));
      const ids: unknown[] = Array.isArray(page.ids) ? page.ids : [];
      const end = page.after;
      if (!Array.isArray(page.ids) || ids.length > receiptPageSize || ids.some((id, i) =>
        !isReceiptId(id) || String(i ? ids[i - 1] : after ?? "") >= id) ||
        (end !== null && (!ids.length || end !== ids.at(-1))) || (seen += ids.length) > 200)
        throw new Error("The wardrobe returned an invalid page.");
      for (const id of ids as string[]) {
        signal?.throwIfAborted();
        let incoming: WardrobeCopy | null;
        let applied: WardrobeApply;
        if (direction === "up") {
          incoming = await localPersonal.wardrobeSyncCopy(profile, id);
          if (!incoming) { totals.conflict++; continue; }
          const response = record(await request(query(), JSON.stringify({ copy: incoming, base: base(id) })));
          const recognized = resultKeys.find(value => value === response.result);
          if (!recognized) throw new Error("The host did not acknowledge the wardrobe item.");
          applied = recognized;
        } else {
          incoming = decodeWardrobe(await request(query({ id })));
          if (incoming.item.id !== id) throw new Error("The host returned a different wardrobe item.");
          applied = await localPersonal.acceptWardrobeSync(profile, incoming, base(id));
        }
        if (applied === "inserted" || applied === "updated" || applied === "exists") remember(id, await wardrobeDigest(incoming));
        totals[applied]++;
      }
      after = typeof end === "string" ? end : null;
    } while (after);
    return totals;
  }

  return { downloaded: down ? await run("down") : null, uploaded: up ? await run("up") : null };
}
