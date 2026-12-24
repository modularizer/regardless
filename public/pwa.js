import { trackShellUpdates } from "./pwa-update.js";

if (window.isSecureContext && "serviceWorker" in navigator) {
  const worker = new URL("./regardless-sw.js", import.meta.url);
  const scope = new URL("./", worker);
  let storage;
  try { storage = sessionStorage; } catch { /* storage unavailable: do not force automatic reload */ }
  trackShellUpdates({
    worker: navigator.serviceWorker, document, window, storage, MessageChannel,
    release: document.querySelector('meta[name="regardless-release"]')?.content,
    workerUrl: worker, scope: scope.pathname,
  }).catch(error=>console.warn("Regardless offline entry is unavailable",error));
}

// Archive controls are optional; their module must not gate browser installability.
void import("./server-connect.js").catch(error=>console.warn("Regardless archive controls are unavailable",error));
