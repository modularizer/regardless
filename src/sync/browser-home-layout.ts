/** Explicit browser-to-host transfer scoped to one configured profile pair. */
import { HomeLayoutError } from "../answer-tools/home-layout-domain.js";
import { readBrowserHomeLayout, requireBrowserHomeProfile, saveBrowserHomeLayout } from "../browser/home-settings.js";
import { isProfileId } from "../storage/household-domain.js";
import type { SyncMode } from "./archive-sync.js";
import { syncClient, syncEndpoint } from "./browser-sync.js";
import {
  compareLayout, homeLayoutSyncRoute, homeLayoutWireLimit, layoutHash, layoutSnapshot, syncDigestPattern,
  validateLayoutCopy, type HomeLayoutSyncResult,
} from "./home-layout.js";

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const resultKeys = ["inserted", "updated", "exists", "retained", "conflict", "unsupported"] as const;

export async function syncHomeLayout(host: string, token: string, mode: SyncMode, owner: string, signal?: AbortSignal) {
  if (mode === "off") return { downloaded: null, uploaded: null };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !isProfileId(owner)) throw new Error("Choose the paired profile and enter its private sync token.");
  await requireBrowserHomeProfile(owner);
  const endpoint = syncEndpoint(host, homeLayoutSyncRoute);
  const request = syncClient(endpoint, token, homeLayoutWireLimit, signal);
  const query = new URLSearchParams({ profile: owner });
  const check = record(await request(new URLSearchParams({ profile: owner, check: "1" })));
  const up = mode === "both" || mode === "upload", down = mode === "both" || mode === "download";
  if (check.profile !== owner || typeof check.pair !== "string" || !syncDigestPattern.test(check.pair) ||
      (up && check.upload !== true) || (down && check.download !== true))
    throw new Error("Layout sync is not enabled for that profile and direction.");
  const key = "regardless:home-layout-sync:" + endpoint.origin + ":" + check.pair;
  let base: string | null = null;
  try {
    const saved = localStorage.getItem(key);
    if (saved && syncDigestPattern.test(saved)) base = saved;
  } catch { /* Missing ancestry cannot overwrite a nonempty layout. */ }
  const remember = async (copy: Parameters<typeof layoutHash>[0]) => {
    base = await layoutHash(copy);
    try { localStorage.setItem(key, base); } catch { /* The next transfer must prove ancestry again. */ }
  };
  async function pull(): Promise<HomeLayoutSyncResult> {
    const response = record(await request(query));
    if (response.support === "unsupported" && response.copy === null) return "unsupported";
    if (response.support !== "portable") throw new Error("The host returned an invalid layout snapshot.");
    if (response.copy === null) return "empty";
    const copy = validateLayoutCopy(response.copy);
    const layout = await readBrowserHomeLayout(owner), here = layoutSnapshot(layout);
    if (here.support !== "portable") return "unsupported";
    const outcome = await compareLayout(base, copy, here.copy);
    signal?.throwIfAborted();
    if (outcome === "updated" || outcome === "inserted") {
      try { await saveBrowserHomeLayout(owner, { ...copy, revision: layout.revision }); }
      catch (error) {
        if (error instanceof HomeLayoutError && error.status === 409) return "conflict";
        throw error;
      }
    }
    if (outcome === "updated" || outcome === "inserted" || outcome === "exists") await remember(copy);
    return outcome;
  }
  async function push(): Promise<HomeLayoutSyncResult> {
    const snapshot = layoutSnapshot(await readBrowserHomeLayout(owner));
    if (snapshot.support !== "portable") return "unsupported";
    if (!snapshot.copy) return "empty";
    const response = record(await request(query, JSON.stringify({ copy: snapshot.copy, base })));
    const outcome = resultKeys.find(result => result === response.result);
    if (!outcome) throw new Error("The host did not acknowledge the layout.");
    if (outcome === "updated" || outcome === "inserted" || outcome === "exists") await remember(snapshot.copy);
    return outcome;
  }
  const downloaded = down ? await pull() : null;
  // If two copies diverged, preserve both exactly. An up-to-date pull already proved equality.
  const uploaded = !up || downloaded === "conflict" || downloaded === "unsupported" ? null
    : downloaded === "inserted" || downloaded === "updated" || downloaded === "exists" ? "exists" : await push();
  return { downloaded, uploaded };
}
