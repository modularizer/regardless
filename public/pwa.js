// Do not force a refresh when a new worker takes over; voice and drafts can be active.
if (window.isSecureContext && "serviceWorker" in navigator) {
  const worker = new URL("./regardless-sw.js", import.meta.url);
  const scope = new URL("./", worker);
  navigator.serviceWorker
    .register(worker, { scope: scope.pathname, updateViaCache: "none" })
    .then((registration) => {
      // Recheck on a normal navigation, even if an older worker supplied the page.
      if (registration.active && !registration.installing && !registration.waiting) return registration.update();
    })
    .catch((error) => console.warn("Regardless offline entry is unavailable", error));
}

// Archive controls are optional; their module must not gate browser installability.
void import("./server-connect.js").catch((error) => console.warn("Regardless archive controls are unavailable", error));
