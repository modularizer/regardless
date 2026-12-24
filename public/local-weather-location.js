// No watchPosition and no exact GPS coordinates sent or stored.
const placeKey = "regardless.weather.place.v1";
const nearbyKey = "regardless.weather.nearby.v1";
const nearbyMaxAge = 7 * 86_400_000;
const promptKey = "regardless.weather.location-requested.v1";
function read(storage, key) {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}
function write(storage, key, value) {
  try {
    window[storage].setItem(key, value);
  } catch {
    /* Private storage may be unavailable. */
  }
}
export function validWeatherPlace(p) {
  if (
    !p ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    typeof p.timezone !== "string" ||
    !Number.isFinite(p.latitude) ||
    Math.abs(p.latitude) > 90 ||
    !Number.isFinite(p.longitude) ||
    Math.abs(p.longitude) > 180
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: p.timezone });
  } catch {
    return null;
  }
  return {
    name: p.name.trim().slice(0, 100),
    region: typeof p.region === "string" ? p.region.slice(0, 100) : "",
    timezone: p.timezone,
    latitude: p.latitude,
    longitude: p.longitude,
    ...(p.terrainLookup === true ? { terrainLookup: true } : {}),
    ...(p.detected === true ? { detected: true } : {}),
    ...(Number.isFinite(p.elevation) && p.elevation >= -500 && p.elevation <= 9000
      ? { elevation: Number(p.elevation.toFixed(1)) } : {}),
  };
}
export function initialWeatherPlace({ rememberedOnly = false, skipNearbyCache = false } = {}) {
  const q = new URLSearchParams(window.location.search),
    lat = q.get("latitude"),
    lon = q.get("longitude");
  if (!rememberedOnly && lat?.trim() && lon?.trim()) {
    const explicit = validWeatherPlace({
      terrainLookup: true,
      latitude: Number(lat),
      longitude: Number(lon),
      elevation: q.get("elevation")?.trim() ? Number(q.get("elevation")) : undefined,
      timezone: q.get("timezone") || "UTC",
      name: q.get("name") || "Selected location",
    });
    if (explicit) return explicit;
  }
  try {
    const session=validWeatherPlace(JSON.parse(read("sessionStorage",placeKey)));
    if(session) return session;
  } catch { /* A stale or invalid session must not block the browser fallback. */ }
  if(skipNearbyCache) return null;
  try {
    const cached=JSON.parse(read("localStorage",nearbyKey));
    const age=Date.now()-cached?.checkedAt;
    if(Number.isFinite(age) && age>=0 && age<=nearbyMaxAge) return validWeatherPlace(cached.place);
    if(cached) window.localStorage.removeItem(nearbyKey);
    return null;
  } catch { return null; }
}
export const rememberWeatherPlace = (p) => write("sessionStorage", placeKey, JSON.stringify(validWeatherPlace(p)));
export function rememberNearbyWeatherPlace(p) {
  // This path is called only after browser location succeeds. Named places
  // visited in chat must not replace the device's /here fallback.
  const point=roundedWeatherPoint(p);
  const place=point && validWeatherPlace({...p,...point,detected:true,name:p.name || "Near me"});
  if(!place) return;
  rememberWeatherPlace(place);
  write("localStorage",nearbyKey,JSON.stringify({place,checkedAt:Date.now()}));
}

async function json(path, params, signal) {
  const r = await fetch("./" + path + "?" + new URLSearchParams(params), { cache: "no-store", signal });
  if (!r.ok) throw new Error("Location lookup unavailable.");
  return r.json();
}
const discover = (point, signal) =>
  json("nearbyWeatherSources", { latitude: point.latitude.toFixed(2), longitude: point.longitude.toFixed(2) }, signal);

export async function detectedWeatherName(place, existing) {
  if (!place || place.name !== "Near me") return null;
  try {
    const result = await (existing ?? discover(place, AbortSignal.timeout(6500)));
    const name = typeof result?.locality === "string" ? result.locality.trim() : "";
    if (!name || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name) || name === place.name) return null;
    return name;
  } catch { return null; }
}
export function locationFailureMessage(code) {
  if (code === 1) return "Your browser didn’t allow location access.";
  if (code === 2) return "Your browser couldn’t find your location. Try “Use my location” again.";
  if (code === 3) return "Location timed out. Try “Use my location” again.";
  return "Your browser didn’t return a location.";
}

export function roundedWeatherPoint(coords) {
  if (typeof coords?.latitude !== "number" || typeof coords?.longitude !== "number" ||
    !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude) ||
    Math.abs(coords.latitude) > 90 || Math.abs(coords.longitude) > 180) return null;
  return { latitude: Number(coords.latitude.toFixed(2)), longitude: Number(coords.longitude.toFixed(2)) };
}

export function bindWeatherLocation({
  onSelect, onStatus, button, allowAuto, suppressGrantedAuto = false, retryPromptOnOpen = false, useDeviceTimezone = false,
}) {
  let revision = 0,
    pending;
  function cancel() {
    revision++;
    pending?.abort();
  }
  async function locate(manual = false) {
    pending?.abort();
    const token = ++revision;
    if (!window.isSecureContext) {
      if (manual || (retryPromptOnOpen && !suppressGrantedAuto)) onStatus("Browser location needs HTTPS or localhost.");
      return;
    }
    if (!navigator.geolocation) {
      if (manual || retryPromptOnOpen) onStatus("This browser doesn’t support location access.");
      return;
    }
    // A browser can report "denied" for a page policy or embedded frame
    // even when the user has never set a site-level block.
    const policy = document.permissionsPolicy ?? document.featurePolicy;
    if (policy?.allowsFeature?.("geolocation") === false) {
      if (manual || (retryPromptOnOpen && !suppressGrantedAuto)) onStatus(
        window.top === window ? "This page’s permissions policy blocks location." : "Open Regardless directly to use location.",
      );
      return;
    }
    onStatus("Finding weather near you…", { pending: true });
    if (!manual) {
      let permission;
      try {
        permission = (await navigator.permissions?.query({ name: "geolocation" }))?.state;
      } catch {
        /* Older browsers. */
      }
      if (token !== revision) return;
      if (permission === "denied") {
        if (retryPromptOnOpen && !suppressGrantedAuto) onStatus(locationFailureMessage(1));
        return;
      }
      // A previous page can have set the flag even if no prompt appeared.
      // Trust the browser's current permission when it says it can ask.
      if ((permission === "granted" && suppressGrantedAuto) ||
        (permission !== "granted" && !(retryPromptOnOpen && permission === "prompt") && read("localStorage", promptKey))) {
        onStatus("");
        return;
      }
    }
    if (token !== revision) return;
    write("localStorage", promptKey, "1");
    let coords;
    try {
      coords = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition((p) => resolve(p.coords), reject, {
          enableHighAccuracy: false,
          timeout: 15_000,
          maximumAge: 180_000,
        }),
      );
    } catch (error) {
      if (token === revision) onStatus(locationFailureMessage(error?.code));
      return;
    }
    if (token !== revision) return;
    const point = roundedWeatherPoint(coords);
    if (!point) {
      onStatus(locationFailureMessage());
      return;
    }
    pending = new AbortController();
    const nearby = discover(point, pending.signal).catch(() => null);
    const lookup = AbortSignal.any([pending.signal, AbortSignal.timeout(4500)]);
    let place;
    try {
      const resolved = await json("resolvePoint", point, lookup);
      place = validWeatherPlace({ ...resolved, ...point, name: "Near me", detected: true });
    } catch {
      // Coordinates succeeded; the separate timezone lookup did not.
    }
    if (token !== revision) return;
    if (place) {
      rememberNearbyWeatherPlace(place);
      onSelect(place, nearby);
      onStatus("");
      return;
    }
    if (useDeviceTimezone) {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const provisional = validWeatherPlace({ ...point, name: "Near me", timezone, detected: true });
      if (provisional) {
        rememberNearbyWeatherPlace(provisional);
        onSelect(provisional, nearby, { provisionalTimezone: true });
        onStatus("Using your device’s time zone.");
        return;
      }
    }
    onStatus("Location found, but its time zone couldn’t be looked up.");
  }
  button?.addEventListener("click", () => void locate(true));
  if (allowAuto) void locate();
  return { cancel, locate: () => locate(true) };
}

export function bindNearbySources(trigger, dialog, list) {
  let active;
  const item = (name, sub, id) => {
    const row = document.createElement("li"),
      title = document.createElement(id ? "a" : "strong"),
      meta = document.createElement("small");
    title.textContent = name;
    meta.textContent = sub;
    if (id) title.href = "https://api.weather.gov/stations/" + encodeURIComponent(id) + "/observations/latest";
    row.append(title, meta);
    return row;
  };
  trigger.addEventListener("click", () => dialog.showModal());
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  return async function update(place, existing) {
    active?.abort();
    const req = new AbortController();
    active = req;
    trigger.hidden = true;
    list.replaceChildren();
    try {
      const data = await (existing ?? discover(place, req.signal));
      if (req.signal.aborted || !data) return;
      if (data.locality && place.name === "Near me") trigger.title = "Near " + data.locality;
      for (const model of data.forecast) list.append(item(model, "Forecast"));
      for (const station of data.stations)
        if (/^[A-Z0-9]{3,12}$/.test(station.id))
          list.append(item(station.name, station.id + " · " + station.distanceKm + " km", station.id));
      if (!data.stations.length)
        list.append(item(data.stationStatus === "none" ? "No stations within 75 km" : "Nearby stations unavailable", ""));
      trigger.hidden = false;
    } catch {
      /* Source lookup is optional, never blocks the forecast. */
    }
  };
}

export function makeNearbySources(container) {
  const trigger = document.createElement("button"),
    dialog = document.createElement("dialog"),
    title = document.createElement("h2"),
    close = document.createElement("button"),
    header = document.createElement("header"),
    list = document.createElement("ul");
  trigger.className = "secondary nearby-source-button";
  trigger.type = "button";
  trigger.textContent = "Nearby sources";
  trigger.hidden = true;
  trigger.setAttribute("aria-haspopup", "dialog");
  dialog.className = "location-picker nearby-source-sheet";
  dialog.setAttribute("aria-labelledby", "nearby-sources-title");
  title.id = "nearby-sources-title";
  title.textContent = "Nearby sources";
  header.className = "location-picker-head";
  close.type = "button";
  close.className = "secondary location-close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close nearby sources");
  header.append(title, close);
  dialog.append(header, list);
  container.append(trigger);
  document.body.append(dialog);
  return bindNearbySources(trigger, dialog, list);
}
