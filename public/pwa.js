// Do not force a refresh when a new worker takes over; voice and drafts can be active.
import "./server-connect.js";
if (window.isSecureContext && "serviceWorker" in navigator) {
  const worker = new URL("./regardless-sw.js", import.meta.url);
  const scope = new URL("./", worker);
  navigator.serviceWorker
    .register(worker, { scope: scope.pathname })
    .catch((error) => console.warn("Regardless offline entry is unavailable", error));
}
