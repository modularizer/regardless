// Do not force a refresh when a new worker takes over; voice and drafts can be active.
if (window.isSecureContext && "serviceWorker" in navigator) {
  const worker = new URL("./regardless-sw.js", import.meta.url);
  const scope = new URL("./", worker);
  navigator.serviceWorker
    .register(worker, { scope: scope.pathname })
    .catch((error) => console.warn("Regardless offline entry is unavailable", error));
}

// Archive controls are optional; their module must not gate browser installability.
void import("./server-connect.js").catch((error) => console.warn("Regardless archive controls are unavailable", error));
