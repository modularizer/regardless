/** Home location map: one search box, labelled map, saved places, and read-only collector status. */
import { createHomeLocationMap } from "./home-location-map.js";
import { validWeatherPlace } from "./local-weather-location.js";

const make = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const action = (text, fn, label) => {
  const b = make("button", text);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  b.addEventListener("click", fn);
  return b;
};
const same = (a, b) => a && b && a.latitude.toFixed(4) === b.latitude.toFixed(4) && a.longitude.toFixed(4) === b.longitude.toFixed(4);
const degree = (p) => p.latitude.toFixed(4) + ", " + p.longitude.toFixed(4);

async function lookup(path, data, signal) {
  const result = await fetch("./" + path + "?" + new URLSearchParams(data), {
    signal,
    headers: { Accept: "application/json", ...(path === "homeCollectionPlaces" && { "X-Regardless-Local": "1" }) },
  });
  if (result.status === 404 && path !== "homeCollectionPlaces") return [];
  if (!result.ok) throw new Error("Lookup unavailable");
  return result.json();
}

export function mountHomePlaces({ dialog, current, favorites, onUse, onSave, onRemove, forecastTerrain = () => null, groundTerrain = () => null }) {
  const get = (selector) => dialog.querySelector(selector);
  const stage = get(".home-map");
  const search = get("form");
  const query = get("input");
  const results = get("[data-location-results]");
  const list = get("[data-location-favorites]");
  const collection = get("[data-location-collection]");
  const collectionHint = get("[data-location-collection-hint]");
  const message = get("#home-places-status");
  const stationStatus = get("[data-location-stations]");
  const toolbar = get("[data-location-selected]");
  const pick = get("[data-location-pick]");
  const exportButton = get("[data-location-export]");
  let selected,
    draft,
    replacing,
    stations = [],
    watch = [],
    watchState = "off",
    timer,
    stationAbort,
    chooseAbort,
    searchAbort,
    watchAbort;
  const map = createHomeLocationMap(stage, {
    onView: scheduleStations,
    onPick: draftAt,
    onSelect: markerClick,
  });
  function cancelLookup() {
    chooseAbort?.abort();
  }
  function labels() {
    const f = favorites();
    const points = stations.map((place) => ({ kind: "station", place }));
    for (const place of watch) if (!f.some((it) => same(it, place))) points.push({ kind: "watch", place });
    for (const place of f) if (!same(place, replacing) && (selected !== place || !draft)) points.push({ kind: "favorite", place });
    if (draft) points.push({ kind: "draft", place: { ...draft, name: "Pin" } });
    else if (
      selected &&
      !f.some((p) => same(p, selected)) &&
      !watch.some((p) => same(p, selected)) &&
      !stations.some((p) => same(p, selected))
    )
      points.push({ kind: "selected", place: selected });
    map.setMarkers(points);
  }
  function scheduleStations(point) {
    clearTimeout(timer);
    stationAbort?.abort();
    timer = setTimeout(() => void stationLookup(point), 350);
  }
  async function stationLookup(point) {
    const request = new AbortController();
    stationAbort = request;
    try {
      const data = await lookup(
        "nearbyWeatherSources",
        { latitude: point.latitude.toFixed(2), longitude: point.longitude.toFixed(2) },
        request.signal,
      );
      if (request.signal.aborted || !dialog.open) return;
      stations = (data.stations ?? []).filter(
        (p) => typeof p.name === "string" && /^[A-Z0-9]{3,12}$/.test(p.id) && Number.isFinite(p.latitude) && Number.isFinite(p.longitude),
      );
      stationStatus.textContent =
        data.stationStatus === "unavailable" ? "Stations unavailable here" : !stations.length ? "No nearby stations" : "Stations";
    } catch {
      if (request.signal.aborted) return;
      stations = [];
      stationStatus.textContent = "Stations unavailable";
    }
    labels();
  }
  function show(place, { move = true, zoom } = {}) {
    cancelLookup();
    draft = replacing = null;
    selected = place;
    map.setPicking(false);
    pick.setAttribute("aria-pressed", "false");
    if (move) map.setView(place, zoom);
    results.replaceChildren();
    message.textContent = "";
    render();
  }
  async function resolve(point) {
    const request = new AbortController();
    cancelLookup();
    chooseAbort = request;
    try {
      const place = validWeatherPlace(await lookup("resolvePoint", point, request.signal));
      if (!place) throw new Error("Invalid place");
      return request.signal.aborted ? null : place;
    } catch {
      if (!request.signal.aborted) message.textContent = "Couldn’t find a time zone here. Try another point.";
      return null;
    }
  }
  async function markerClick({ place, kind }) {
    if (kind === "draft") return;
    show(place);
    if (validWeatherPlace(place)) return;
    const next = await resolve({ latitude: place.latitude, longitude: place.longitude });
    if (next) {
      selected = { ...next, ...place };
      render();
    }
  }
  function draftAt(point, marker) {
    cancelLookup();
    if (marker?.kind === "favorite") replacing = marker.place;
    else if (marker?.kind !== "draft" && !pick.matches('[aria-pressed="true"]')) return;
    draft = { latitude: Number(point.latitude.toFixed(4)), longitude: Number(point.longitude.toFixed(4)) };
    if (selected && replacing) selected = replacing;
    map.setPicking(false);
    pick.setAttribute("aria-pressed", "false");
    message.textContent = "";
    render();
  }
  async function applyDraft(save) {
    const pending = draft;
    if (!pending) return;
    void announce("Checking time zone…");
    const checked = await resolve(pending);
    if (!checked || pending !== draft) return;
    const next = { ...checked, ...pending, name: replacing?.name || checked.name, region: checked.region };
    if (save) {
      const old = replacing;
      const error = onSave(next, old);
      if (error) {
        void announce(error);
        return;
      }
      show(next, { move: false });
      if (old && same(old, current())) onUse(next);
      void announce(old ? "Saved pin moved." : "Place saved.");
    } else use(next);
  }
  function announce(text) {
    message.textContent = text;
  }
  function use(place) {
    if (!validWeatherPlace(place)) return;
    onUse(place);
    dialog.close();
  }
  function syncTerrain() {
    const detail = toolbar.querySelector("[data-location-terrain]");
    if (!detail) return;
    const active = current();
    const reported = same(selected, active) && selected?.elevation === active?.elevation ? forecastTerrain() : null;
    const ground = same(selected, active) && selected?.elevation === active?.elevation ? groundTerrain() : null;
    const meters = Number.isFinite(reported) ? reported : selected?.elevation ?? ground?.elevationM;
    detail.hidden = !Number.isFinite(meters);
    detail.textContent = detail.hidden ? "" : Math.round(meters * 3.28084).toLocaleString() +
      " ft · " + (Number.isFinite(reported) ? "forecast elevation" : "ground elevation");
    if (ground?.source && Number.isFinite(ground.elevationM) && (reported == null || Math.abs(reported-ground.elevationM) < 2)) {
      detail.textContent = Math.round(ground.elevationM * 3.28084).toLocaleString() +
        " ft · " + ground.source + (Number.isFinite(reported) ? " forecast elevation" : " ground elevation");
    }
    if (Number.isFinite(reported)) detail.title = "Terrain elevation used by the forecast model, not the elevation of a nearby station.";
    else detail.removeAttribute("title");
  }
  function render() {
    labels();
    toolbar.replaceChildren();
    const name = make("div", "");
    const shown = draft ?? selected;
    if (shown) {
      name.append(
        make("strong", draft ? (replacing ? "Move " + replacing.name : "Dropped pin") : selected.name),
        make("small", draft ? degree(draft) : selected.region || degree(selected)),
      );
      if (!draft) {
        const terrain = make("small");
        terrain.dataset.locationTerrain = "";
        name.append(terrain);
      }
      toolbar.append(name);
      syncTerrain();
    }
    if (draft) {
      toolbar.append(
        action("Cancel", () => show(selected ?? current(), { move: false })),
        action(replacing ? "Move pin" : "Save pin", () => void applyDraft(true)),
      );
      if (!replacing) toolbar.append(action("Use", () => void applyDraft(false), "Use pin"));
    } else if (selected) {
      const save = action(
        "☆",
        () => {
          const error = onSave(selected);
          render();
          announce(error || "Place saved.");
        },
        "Save " + selected.name,
      );
      save.disabled = !validWeatherPlace(selected) || favorites().some((p) => same(p, selected));
      toolbar.append(save);
      const useButton = action("Use", () => use(selected), "Use " + selected.name);
      useButton.disabled = !validWeatherPlace(selected);
      toolbar.append(useButton);
    }
    list.replaceChildren();
    const all = favorites();
    for (const item of all) {
      const row = make("li");
      const button = action(item.name, () => show(item), "Center map on " + item.name);
      if (same(item, current())) button.setAttribute("aria-current", "location");
      button.append(make("small", watch.some((place) => same(place, item)) ? "In collection plan" : item.region || degree(item)));
      const move = action(
        "↔",
        () => {
          show(item);
          replacing = item;
          draft = { latitude: item.latitude, longitude: item.longitude };
          map.setPicking(true);
          pick.setAttribute("aria-pressed", "true");
          render();
          stage.focus();
        },
        "Move " + item.name,
      );
      const remove = action(
        "×",
        () => {
          const error = onRemove(item);
          replacing = draft = null;
          render();
          const nextFocus = list.querySelector("button") ?? pick;
          nextFocus.focus();
          announce(error || "Place removed.");
        },
        "Remove " + item.name,
      );
      row.append(button, move, remove);
      list.append(row);
    }
    if (!all.length) list.append(make("li", "No saved places yet.", "home-place-note"));
    exportButton.disabled = !all.length;
    collection.replaceChildren();
    for (const place of watch) {
      const saved = all.find((p) => same(place, p));
      const item = make("li");
      item.append(
        action(
          saved?.name || place.name,
          () => void markerClick({ place: saved ?? place, kind: "watch" }),
          "Center map on " + (saved?.name || place.name),
        ),
      );
      collection.append(item);
    }
    collectionHint.textContent = {
      off: "Favorites don’t start collection.",
      ready: "Configured for collection. Schedule status isn’t verified.",
      unavailable: "The collection plan couldn’t be read.",
    }[watchState];
  }
  async function loadCollection() {
    watchAbort?.abort();
    const request = new AbortController();
    watchAbort = request;
    try {
      const data = await lookup("homeCollectionPlaces", {}, request.signal);
      if (request.signal.aborted || !dialog.open) return;
      watchState = data.status;
      watch = Array.isArray(data.places) ? data.places : [];
      render();
    } catch {
      if (request.signal.aborted) return;
      watch = [];
      watchState = "unavailable";
      render();
    }
  }
  pick.addEventListener("click", () => {
    const picking = pick.getAttribute("aria-pressed") !== "true";
    map.setPicking(picking);
    pick.setAttribute("aria-pressed", String(picking));
    if (picking) {
      stage.focus();
      announce("Tap the map to drop a pin, or drag a saved pin to move it.");
    } else announce("");
  });
  get("[data-location-zoom-out]").addEventListener("click", () => map.zoom(-1));
  get("[data-location-zoom-in]").addEventListener("click", () => map.zoom(1));
  search.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = query.value.trim();
    if (text.length < 2) return;
    searchAbort?.abort();
    const request = new AbortController();
    searchAbort = request;
    results.replaceChildren();
    announce("Searching…");
    void (async () => {
      const coordinates = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/.exec(text);
      try {
        const match = coordinates
          ? lookup("resolvePoint", { latitude: Number(coordinates[1]), longitude: Number(coordinates[2]) }, request.signal)
          : /^(?:[A-Z]{4}|GHCND:[A-Z0-9]+)$/.test(text.toUpperCase())
            ? lookup("findStation", { code: text.toUpperCase() }, request.signal)
            : /^\d+\s+\S/.test(text)
              ? lookup("findAddress", { address: text }, request.signal)
              : lookup("searchPlaces", { name: text }, request.signal);
        let data = await match;
        if (Array.isArray(data) && !data.length && /^[A-Za-z]{4}$/.test(text))
          data = await lookup("searchPlaces", { name: text }, request.signal);
        if (request.signal.aborted) return;
        const options = (Array.isArray(data) ? data : [data]).map(validWeatherPlace).filter(Boolean).slice(0, 6);
        if (options.length === 1) show(options[0], { zoom: 11 });
        else {
          announce(options.length ? "" : "No matches. Try a city, street address, station ID, or coordinates.");
          for (const option of options) {
            const result = action(option.name, () => show(option, { zoom: 11 }));
            result.append(make("small", option.region));
            results.append(result);
          }
        }
      } catch {
        if (!request.signal.aborted) announce("Search unavailable. You can still move the map or place a pin.");
      }
    })();
  });
  exportButton.addEventListener("click", () => {
    const places = favorites().map(({ latitude, longitude, name, region, timezone }) => ({ latitude, longitude, name, region, timezone }));
    if (!places.length) return;
    const file = URL.createObjectURL(new Blob([JSON.stringify({ places }, null, 2) + "\n"], { type: "application/json" }));
    const link = make("a");
    link.href = file;
    link.download = "watch-locations.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(file), 1000);
    announce("Watch file downloaded. Add it to your collector setup to start recording.");
  });
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    [stationAbort, chooseAbort, searchAbort, watchAbort].forEach((r) => r?.abort());
    map.close();
  });
  return {
    syncTerrain,
    open() {
      if (dialog.open) return;
      selected = current();
      draft = replacing = null;
      results.replaceChildren();
      announce("");
      map.setPicking(false);
      pick.setAttribute("aria-pressed", "false");
      dialog.showModal();
      map.open(selected);
      render();
      void loadCollection();
    },
    locationChanged(place) {
      if (dialog.open) show(place);
    },
  };
}

