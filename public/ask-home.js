import { activeProfile, personalMedia, pencilIcon } from "./household.js";

const widgets = {
  "current-weather": {
    label: "Latest reading",
    route: "currentForecastHistory",
    ask: "What is happening now and what did forecasts say for this hour?",
    icon: "thermometer",
  },
  "forecast-week": {
    label: "Next seven days",
    route: "weeklyForecastEvolution",
    ask: "How have forecasts for the next seven days evolved?",
    icon: "calendar",
  },
  "forecast-confidence": {
    label: "Forecast highs",
    route: "forecastBlend",
    ask: "Show the blended forecast and its confidence",
    icon: "wave",
  },
  "forecast-notices": {
    label: "Forecast notices",
    route: "forecastChangeNotices",
    ask: "Show forecast change notifications",
    icon: "bell",
  },
};
const shortcuts = {
  outfit: { label: "What to wear", ask: "What should I wear today?", icon: "shirt" },
  "weather-reports": { label: "Find reports", prefill: "Find weather reports: ", icon: "search" },
  "saved-reports": { label: "Saved reports", ask: "Show saved weather reports", icon: "bookmark" },
  "forecast-compare": { label: "Compare forecasts", ask: "How do forecast sources differ this week?", icon: "wave" },
  journal: { label: "Record weather", path: "/explore.html?homeAction=journal", icon: "book" },
  sources: { label: "Add a source", path: "/source-studio.html", icon: "plus" },
};
const fixedBookmarks = {
  "/": "Forecast",
  "/wardrobe.html": "Wardrobe",
  "/sports.html": "Trails",
  "/marine.html": "Marine",
  "/sensors.html": "Sensors",
  "/watch.html": "Watch an area",
  "/source-studio.html": "Source Studio",
  "/component-library.html": "Components",
};
const paths = {
  thermometer: "M9 13.5V5a3 3 0 0 1 6 0v8.5a5 5 0 1 1-6 0ZM12 8v8",
  calendar: "M3 7h18v14H3zM7 3v6m10-6v6M3 11h18m-14 5h3m3 0h4",
  wave: "M3 17l5-7 4 4 7-8m-4 0h4v4M3 21h18",
  bell: "M6 17h12l-2-3v-4a4 4 0 0 0-8 0v4l-2 3Zm4 3h4",
  shirt: "m8 4-5 3 2 5 3-1v9h8v-9l3 1 2-5-5-3c-1 2-7 2-8 0Z",
  search: "M16 16l4 4m-9-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z",
  bookmark: "M6 4h12v16l-6-4-6 4z",
  book: "M6 4h13v16H6a2 2 0 0 1 0-4h13M6 4a2 2 0 0 0-2 2v12",
  plus: "M12 5v14M5 12h14",
};
const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const button = (label, fn, cls = "secondary") => {
  const b = make("button", cls, label);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    p = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  p.setAttribute("d", paths[name] ?? paths.bookmark);
  svg.append(p);
  return svg;
};
const F = (c) => (Number.isFinite(c) ? Math.round(c * 1.8 + 32) + "°" : "—");
const defaults = {
  version: 1,
  revision: 0,
  widgets: [],
  shortcuts: [],
  bookmarks: [],
};
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function art(id, fallback, assets) {
  if (!assets?.[id] || reduced()) return icon(fallback);
  const img = make("img", "home-art");
  img.alt = "";
  img.loading = "lazy";
  img.src = personalMedia("./homeAsset/" + encodeURIComponent(assets[id]));
  img.onerror = () => img.replaceWith(icon(fallback));
  return img;
}
function linkFor(path, label) {
  if (typeof path !== "string" || !/^\/(?![\\/])/.test(path)) return null;
  const u = new URL("." + path, import.meta.url);
  if (u.origin !== window.location.origin || u.username || u.password) return null;
  const a = make("a", null, label);
  a.href = u.pathname + u.search;
  return a;
}
export function mountPersonalHome({
  root,
  dialog,
  fetchData,
  locate,
  ask,
  prefill,
  status,
  customize = root.querySelector("[data-home-customize]"),
}) {
  let layout = structuredClone(defaults),
    selected,
    canSave = false,
    capabilities,
    updates,
    work,
    renderEpoch = 0,
    loadEpoch = 0;
  const tiles = root.querySelector("[data-home-widgets]"),
    buttons = root.querySelector("[data-home-shortcuts]"),
    bookmarks = root.querySelector("[data-home-bookmarks]");
  const editor = dialog?.querySelector("[data-home-selections]"),
    note = dialog?.querySelector("[data-home-note]"),
    done = dialog?.querySelector("[data-home-save]");
  if (dialog && customize && editor && note && done) {
    customize.append(pencilIcon());
    customize.addEventListener("click", () => {
      selected = structuredClone(layout);
      note.textContent = canSave ? "" : "Enable the local archive to save your layout.";
      edit();
      dialog.showModal();
    });
    dialog.querySelector("[data-home-close]").addEventListener("click", () => dialog.close());
    done.addEventListener("click", async () => {
      if (!canSave || !selected || done.disabled) return;
      done.disabled = true;
      try {
        await save(selected);
        dialog.close();
      } catch (e) {
        note.textContent = e.message;
      } finally {
        done.disabled = !canSave;
      }
    });
  }
  const supports = (key, id) => capabilities === undefined || capabilities[key].includes(id);
  const labelFor = (id, item) => capabilities && id === "current-weather" ? "Current forecast" : item.label;
  function showWeek(days, source, value, detail) {
    const numbers = days.map((d) => d.high).filter(Number.isFinite);
    if (!numbers.length) {
      detail.textContent = "No daily highs available";
      return;
    }
    const low = Math.min(...numbers), high = Math.max(...numbers);
    value.textContent = F(low) + "–" + F(high);
    detail.textContent = source + " · daily highs";
    const bars = make("span", "home-week-bars");
    bars.setAttribute("aria-hidden", "true");
    for (const d of days) {
      const bar = make("i", Number.isFinite(d.high) ? "" : "home-gap");
      if (Number.isFinite(d.high)) bar.style.setProperty("--fill", 22 + (78 * (d.high - low)) / Math.max(1, high - low) + "%");
      bars.append(bar);
    }
    value.after(bars);
  }
  function drawWidget(id, tile, signal, epoch) {
    const w = widgets[id],
      spot = locate();
    const needsPlace = id !== "forecast-notices";
    if (needsPlace && (!spot || !Number.isFinite(spot.latitude))) return;
    const params = needsPlace
      ? "?" + new URLSearchParams({ latitude: spot.latitude, longitude: spot.longitude, timezone: spot.timezone })
      : "";
    const value = tile.querySelector("strong"),
      detail = tile.querySelector("small");
    const localOverview = capabilities && (id === "current-weather" || id === "forecast-week");
    void fetchData((localOverview ? "homeForecast" : w.route) + params, signal)
      .then((data) => {
        if (signal.aborted || epoch !== renderEpoch) return;
        if (localOverview) {
          const source = data.source || "Forecast";
          const attribution = data.stale ? "Saved · " + source : source;
          if (id === "current-weather") {
            value.textContent = F(data.current?.temperature);
            detail.textContent = Number.isFinite(data.current?.temperature) ? attribution + " · forecast estimate" : "No current forecast";
          } else if (id === "forecast-week") {
            showWeek((data.days ?? []).slice(0, 7), attribution, value, detail);
          }
        } else if (id === "current-weather") {
          value.textContent = F(data.current?.temperature);
          const t = data.current?.observedAt;
          const stamp =
            t && Number.isFinite(Date.parse(t))
              ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: spot.timezone }).format(new Date(t))
              : "";
          detail.textContent = data.current ? [data.current.source, stamp].filter(Boolean).join(" · ") : "No recent measurement";
        } else if (id === "forecast-notices") {
          value.textContent = String(data.notices?.length ?? 0);
          detail.textContent = "Forecast changes";
        } else if (id === "forecast-confidence") {
          const next = data.days?.[0],
            range = next?.confidence?.status === "estimated" ? next.confidence.interval : null;
          value.textContent = F(next?.blend?.mean);
          detail.textContent = range ? F(range.low) + "–" + F(range.high) + " estimated range" : "No calibrated range";
        } else {
          const source = (data.sources ?? [])
            .filter((s) => s.current?.days?.some((d) => Number.isFinite(d.high)))
            .sort(
              (a, b) =>
                b.current.days.filter((d) => Number.isFinite(d.high)).length - a.current.days.filter((d) => Number.isFinite(d.high)).length,
            )[0];
          if (!source) {
            detail.textContent = "No complete daily highs";
            return;
          }
          showWeek(source.current.days.slice(0, 7), source.label, value, detail);
        }
      })
      .catch(() => {
        if (!signal.aborted && epoch === renderEpoch) detail.textContent = "Not available";
      });
  }
  function render() {
    work?.abort();
    work = new AbortController();
    const epoch = ++renderEpoch,
      signal = work.signal;
    tiles.replaceChildren();
    buttons.replaceChildren();
    bookmarks.replaceChildren();
    const visible = !root.closest(".ask-page")?.matches('[data-turn="ready"]');
    for (const id of layout.widgets) {
      const w = widgets[id];
      if (!w || !supports("widgets", id)) continue;
      // Keep the static overview shortcuts on Home; analysis widgets run their exact Ask tools.
      const overview = capabilities && (id === "current-weather" || id === "forecast-week");
      const tile = overview ? linkFor("/") : button(undefined, () => ask(w.ask), "home-tile");
      if (!tile) continue;
      tile.className = "home-tile";
      tile.append(
        make("span", "home-tile-label", labelFor(id, w)),
        art(id, w.icon, layout.images),
        make("strong", null, "—"),
        make("small", null, visible ? "Checking…" : ""),
      );
      tiles.append(tile);
      if (visible) drawWidget(id, tile, signal, epoch);
    }
    for (const id of layout.shortcuts) {
      const item = shortcuts[id];
      if (!item || !supports("shortcuts", id)) continue;
      const act = item.path ? linkFor(item.path) : button(undefined, () => (item.ask ? ask(item.ask) : prefill(item.prefill)));
      if (!act) continue;
      act.className = "home-chip";
      act.append(art(id, item.icon, layout.images), document.createTextNode(item.label));
      buttons.append(act);
    }
    for (const entry of layout.bookmarks) {
      if (!entry.path.startsWith("/ask.html?q=") && !supports("bookmarks", entry.path)) continue;
      const a = linkFor(entry.path, entry.label);
      if (a) {
        a.className = "home-chip";
        a.prepend(icon("bookmark"));
        bookmarks.append(a);
      }
    }
    bookmarks.hidden = !bookmarks.childElementCount;
  }
  async function save(value) {
    if (!canSave) throw Error("Enable the local archive to save your home.");
    const data = await fetchData("saveHomeLayout", undefined, value);
    layout = data.layout;
    render();
  }
  async function refresh() {
    const epoch = ++loadEpoch;
    try {
      const data = await fetchData("homeLayout", undefined);
      if (epoch !== loadEpoch) return;
      layout = data.layout;
      canSave = data.canSave === true;
      if (data.capabilities?.runtime === "browser") {
        capabilities = data.capabilities;
        if (!updates && typeof BroadcastChannel !== "undefined") {
          try {
            updates = new BroadcastChannel("regardless-browser-home-changes");
            updates.onmessage = ({ data: change }) => {
              if (change?.owner === activeProfile() && Number.isSafeInteger(change.revision) && change.revision > layout.revision)
                void refresh();
            };
          } catch (error) {
            // A sandbox may deny notifications; a normal reload still reads the persisted layout.
            if (!(error instanceof DOMException)) throw error;
          }
        }
      }
    } catch {
      if (epoch !== loadEpoch) return;
      canSave = false;
    }
    if (dialog?.open && !selected) dialog.close();
    if (epoch === loadEpoch) render();
  }
  function edit() {
    if (!selected || !editor || !done || !note) return;
    editor.replaceChildren();
    done.disabled = !canSave;
    const focusAfter = (selector) =>
      queueMicrotask(() => [...editor.querySelectorAll("button")].find((b) => b.dataset.homeControl === selector)?.focus());
    for (const [heading, key, catalog] of [
      ["Widgets", "widgets", widgets],
      ["Shortcuts", "shortcuts", shortcuts],
    ]) {
      editor.append(make("h3", null, heading));
      const group = make("div", "home-edit-list");
      const order = [...selected[key], ...Object.keys(catalog).filter((id) => !selected[key].includes(id))];
      for (const item of order) {
        if (!supports(key, item)) continue;
        const i = selected[key].indexOf(item),
          row = make("div", "home-edit-row");
        const label = labelFor(item, catalog[item]);
        const choice = button(label, () => {
          if (i < 0) selected[key].push(item);
          else selected[key].splice(i, 1);
          edit();
          focusAfter(item);
        });
        choice.setAttribute("aria-pressed", String(i >= 0));
        choice.dataset.homeControl = item;
        choice.prepend(icon(catalog[item].icon));
        row.append(choice);
        if (i >= 0 && selected[key].length > 1) {
          for (const [delta, sign, word] of [
            [-1, "↑", "earlier"],
            [1, "↓", "later"],
          ]) {
            const shift = button(sign, () => {
              [selected[key][i], selected[key][i + delta]] = [selected[key][i + delta], selected[key][i]];
              edit();
              focusAfter(item);
            });
            shift.disabled = i + delta < 0 || i + delta >= selected[key].length;
            shift.setAttribute("aria-label", "Move " + label + " " + word);
            row.append(shift);
          }
        }
        group.append(row);
      }
      editor.append(group);
    }
    editor.append(make("h3", null, "Bookmarks"));
    const pins = make("div", "home-edit-list");
    for (const pin of selected.bookmarks) {
      const row = make("div", "home-edit-row"),
        rm = button("×", () => {
          selected.bookmarks = selected.bookmarks.filter((b) => b.id !== pin.id);
          edit();
          editor.querySelector("[data-home-control]")?.focus();
        });
      rm.setAttribute("aria-label", "Remove " + pin.label);
      row.append(make("span", null, pin.label), rm);
      pins.append(row);
    }
    const add = make("div", "home-edit-picks");
    for (const [path, label] of Object.entries(fixedBookmarks)) {
      if (!supports("bookmarks", path) || selected.bookmarks.some((b) => b.path === path)) continue;
      const b = button("+ " + label, () => {
        if (selected.bookmarks.length >= 24) {
          note.textContent = "Home can hold 24 bookmarks.";
          return;
        }
        selected.bookmarks.push({ id: crypto.randomUUID(), label, path });
        edit();
        pins?.focus?.();
      });
      add.append(b);
    }
    editor.append(pins, add);
  }
  async function pinQuestion(question) {
    if (typeof question !== "string" || !question.trim()) return;
    const path = "/ask.html?q=" + encodeURIComponent(question.trim().slice(0, 240));
    if (layout.bookmarks.some((b) => b.path === path)) {
      status("Already bookmarked.");
      return;
    }
    if (layout.bookmarks.length >= 24) {
      status("Home can hold 24 bookmarks.", true);
      return;
    }
    try {
      await save({ ...layout, bookmarks: [...layout.bookmarks, { id: crypto.randomUUID(), label: question.trim().slice(0, 72), path }] });
      status("Bookmarked on Home.");
    } catch (e) {
      status(e.message, true);
    }
  }
  void refresh();
  return { refresh, render, pinQuestion };
}
