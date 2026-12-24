/** Keep active drafts intact; only an untouched document restarts to load a newer shell. */
export function trackShellUpdates({worker, document, window, storage, MessageChannel, release, workerUrl, scope}) {
  let registration, updating, pending = false, interacted = false, restarted = false;
  const markInteraction = event => { if (event.isTrusted !== false) interacted = true; };
  for (const event of ["pointerdown", "keydown", "input", "touchstart"]) document.addEventListener(event, markInteraction, true);
  const restart = next => {
    if (interacted || restarted) return;
    if (document.visibilityState !== "visible") { pending = next; return; }
    // Guard against a stale CDN document repeatedly reloading the same page.
    const marker = release + ":" + next;
    try {
      if (storage.getItem("regardless.shell-reload") === marker) return;
      storage.setItem("regardless.shell-reload", marker);
    } catch { return; }
    restarted = true;
    window.location.reload();
  };
  const verifyController = () => {
    const active = worker.controller;
    if (!active || !release) return;
    if (active.state !== "activated") {
      active.addEventListener("statechange", verifyController, {once:true});
      return;
    }
    const channel = new MessageChannel();
    const timer = setTimeout(()=>channel.port1.close(), 2500);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      const data=event.data;
      if (worker.controller !== active || data?.type !== "regardless:release" || !/^[0-9a-f]{16}$/.test(data.revision)) return;
      if (data.revision !== release) restart(data.revision);
      else {
        pending=false;
        try { storage.removeItem("regardless.shell-reload"); } catch { /* storage optional */ }
      }
    };
    active.postMessage({type:"regardless:release"}, [channel.port2]);
  };
  worker.addEventListener("controllerchange", verifyController);
  const check = () => {
    if (!registration?.active || registration.installing || registration.waiting || updating) return;
    updating = registration.update().catch(() => {}).finally(()=>{ updating=undefined; });
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (pending) restart(pending);
    check();
    verifyController();
  });
  window.addEventListener("online", check);
  window.addEventListener("pageshow", event => { if (event.persisted) { check(); verifyController(); } });
  return worker.register(workerUrl, {scope, updateViaCache:"none"}).then(value=>{
    registration=value;
    verifyController();
    check();
    return value;
  });
}
