import { profileFetch } from "./household.js";
const $ = (id) => document.getElementById(id);
export function bindAskPush() {
  const trigger = $("ask-notification-settings"),
    sheet = $("ask-push-sheet");
  if (!trigger || !sheet) return;
  const state = $("ask-push-status"),
    enable = $("ask-push-enable"),
    disable = $("ask-push-disable"),
    test = $("ask-push-test");
  let config,
    registration,
    busy = false;
  async function api(path, data) {
    const r = await profileFetch("./" + path, {
      cache: "no-store",
      ...(data
        ? { method: "POST", headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" }, body: JSON.stringify(data) }
        : {}),
    });
    const value = await r.json();
    if (!r.ok) throw Error(value.error || "Notifications are unavailable.");
    return value;
  }
  function paint(message) {
    state.textContent = message;
  }
  function supported() {
    return isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  async function sync() {
    enable.hidden = disable.hidden = test.hidden = true;
    if (!supported()) {
      paint("Use an installed app or a secure browser that supports Web Push.");
      return;
    }
    try {
      config = await api("pushStatus");
      if (!config.available) {
        paint("Notifications need the local archive and server push keys.");
        return;
      }
      registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active) {
        paint("Open Regardless online once to finish installing app support.");
        return;
      }
      const subscription = await registration.pushManager.getSubscription();
      if (Notification.permission === "denied") {
        paint("Notifications are blocked. Enable them in browser settings to try again.");
        return;
      }
      enable.hidden = false;
      enable.textContent = subscription ? "Enable for this profile" : "Enable notifications";
      disable.hidden = !subscription;
      test.hidden = !config.subscriptions;
      paint(
        config.subscriptions ? "Forecast notices can reach the devices you’ve enabled for this profile." : "Off until you choose Enable.",
      );
    } catch (error) {
      paint(error.message);
    }
  }
  trigger.addEventListener("click", () => {
    if ($("ask-plus-sheet").open) $("ask-plus-sheet").close();
    sheet.showModal();
    void sync();
  });
  async function perform(action) {
    if (busy) return;
    busy = true;
    enable.disabled = disable.disabled = test.disabled = true;
    try {
      await action();
    } catch (error) {
      paint(error.message);
    } finally {
      busy = false;
      enable.disabled = disable.disabled = test.disabled = false;
    }
  }
  enable.addEventListener(
    "click",
    () =>
      void perform(async () => {
        if (!registration || !config?.publicKey) return;
        if ((await Notification.requestPermission()) !== "granted") {
          await sync();
          return;
        }
        const raw = atob(config.publicKey.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (config.publicKey.length % 4)) % 4));
        const applicationServerKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
        let sub = await registration.pushManager.getSubscription();
        const created = !sub;
        sub ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        const { endpoint, keys, expirationTime } = sub.toJSON();
        try {
          await api("savePushSubscription", { endpoint, keys, expirationTime });
        } catch (e) {
          if (created) await sub.unsubscribe().catch(() => {});
          throw e;
        }
        await sync();
      }),
  );
  disable.addEventListener(
    "click",
    () =>
      void perform(async () => {
        const sub = await registration?.pushManager.getSubscription();
        if (!sub) return;
        // Confirm this profile owns it first. A different profile must disable from its own settings.
        const result = await api("removePushSubscription", { endpoint: sub.endpoint });
        if (!result.removed) throw Error("This subscription is not saved for this profile.");
        await sub.unsubscribe();
        await sync();
      }),
  );
  test.addEventListener(
    "click",
    () =>
      void perform(async () => {
        const r = await api("testProfilePush", {});
        paint(
          r.sent
            ? "Accepted by " + r.sent + " push " + (r.sent === 1 ? "service" : "services") + ". Check your notifications."
            : "No push service accepted the test.",
        );
      }),
  );
}
