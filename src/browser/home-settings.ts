/** Household-scoped home personalization stored with atomic compare-and-swap in IndexedDB. */
import {
  defaultHomeLayout, HomeLayoutError, homeLayoutRevisionConflict, parseHomeLayout, parseHomeLayoutWrite,
  type HomeLayout,
} from "../answer-tools/home-layout-domain.js";
import { isProfileId, primaryProfileId } from "../storage/household-domain.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { browserHomeCapabilities, validateBrowserHomeLayout } from "../answer-tools/browser-home-capabilities.js";
export { browserHomeCapabilities } from "../answer-tools/browser-home-capabilities.js";
import { localPersonal } from "./personal-store.js";

const databaseName = "regardless-browser-home";
const preferences = "preferences";
const changes = "regardless-browser-home-changes";
let opening: Promise<IDBDatabase> | undefined;
let channel: BroadcastChannel | undefined;

function getDB() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new HomeLayoutError("Close another Regardless tab and retry.", 503));
    };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(preferences);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch((error) => { opening = undefined; throw error; });
}

export async function requireBrowserHomeProfile(id: string) {
  if (!isProfileId(id)) throw new HomeLayoutError("Choose a valid household profile.");
  if (id !== primaryProfileId && !(await localPersonal.profiles()).profiles.some((entry) => entry.id === id))
    throw new HomeLayoutError("That household profile is not available.", 404);
  return id;
}


export async function readBrowserHomeLayout(owner: string): Promise<HomeLayout> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(preferences, "readonly");
    const request = tx.objectStore(preferences).get(owner);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => {
      try { resolve(request.result === undefined ? defaultHomeLayout() : parseHomeLayout(request.result)); }
      catch (error) { reject(error); }
    };
  });
}

export async function saveBrowserHomeLayout(owner: string, input: unknown): Promise<HomeLayout> {
  const checked = parseHomeLayoutWrite(input);
  validateBrowserHomeLayout(checked);
  const db = await getDB();
  const saved = await new Promise<HomeLayout>((resolve, reject) => {
    const tx = db.transaction(preferences, "readwrite");
    const store = tx.objectStore(preferences);
    const request = store.get(owner);
    let error: unknown;
    const next = { ...checked, revision: checked.revision + 1 };
    request.onsuccess = () => {
      try {
        const prior = request.result === undefined ? defaultHomeLayout() : parseHomeLayout(request.result);
        if (prior.revision !== checked.revision) throw homeLayoutRevisionConflict();
        store.put(next, owner);
      } catch (cause) { error = cause; tx.abort(); }
    };
    tx.onabort = () => reject(error ?? tx.error);
    tx.oncomplete = () => resolve(next);
  });
  // Cross-tab invalidation carries no layout data. The receiving profile re-reads its own state.
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel ??= new BroadcastChannel(changes);
      channel.postMessage({ owner, revision: saved.revision });
    } catch (error) {
      // Some browser contexts deny channels. Persistence already committed; normal refresh still works.
      if (!(error instanceof DOMException)) throw error;
    }
  }
  return saved;
}

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Respond to just the same home-layout routes used by the hosted website. */
export async function handleBrowserHomeLayout(route: string, request: Request): Promise<Response | undefined> {
  if (route !== "homeLayout" && route !== "saveHomeLayout") return undefined;
  const writing = route === "saveHomeLayout";
  if (request.method !== (writing ? "POST" : "GET")) return reply({ error: "That method is not supported." }, 405);
  try {
    request.signal.throwIfAborted();
    if (writing && request.headers.get("x-regardless-local") !== "1")
      return reply({ error: "Only the local dashboard can use this action." }, 403);
    const owner = await requireBrowserHomeProfile(request.headers.get("x-regardless-profile") ?? primaryProfileId);
    if (!writing) return reply({ layout: await readBrowserHomeLayout(owner), canSave: true, capabilities: browserHomeCapabilities });
    if (!request.body || request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return reply({ error: "Expected JSON." }, 415);
    let value: unknown;
    try { value = JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 32_768))); }
    catch { return reply({ error: "The home layout is too large or is not valid JSON." }, 400); }
    request.signal.throwIfAborted();
    return reply({ layout: await saveBrowserHomeLayout(owner, value), canSave: true, capabilities: browserHomeCapabilities });
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof HomeLayoutError) return reply({ error: error.message }, error.status);
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      return reply({ error: "Browser storage is full. Your home layout was not saved." }, 507);
    return reply({ error: "The browser home layout archive could not be opened or written." }, 503);
  }
}
