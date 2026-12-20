/** Compare archived hourly forecast responses, never weather codes or missing values.
 * Wall-clock indices compare the same local hour in successive forecasts.
 */
const HOUR = 3_600_000;
const MAX_SHIFT = 24;
const limits = {
  snow: { wet: 0.1, significant: 2.54, delta: 2.54, field: "snowfallCm" },
  rain: { wet: 0.25, significant: 6.35, delta: 5.08, field: "rainMm" },
  wind: { wet: 48.28032, significant: 56.32704, delta: 16.09344, field: "gustKmh" },
};

function localHour(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:00(?::00)?$/.test(value)
    ? Date.parse(value.slice(0, 16) + ":00Z") / HOUR : NaN;
}

export function stormSnapshot(forecast) {
  const at = Date.parse(forecast?.retrievedAt);
  if (forecast?.stale || !Number.isFinite(at) || typeof forecast.source !== "string" || !forecast.source) return null;
  const slots = {};
  for (const row of forecast.hours ?? []) {
    const hour = localHour(row.time);
    if (!Number.isFinite(hour)) continue;
    for (const [kind, { field }] of Object.entries(limits)) {
      const value = row[field];
      // Water/snow totals are for the hour ending at this timestamp. Gusts are stamped on the hour.
      const start = hour - (kind === "wind" ? 0 : 1);
      (slots[kind] ??= {})[start] = Number.isFinite(value) && value >= 0 ? value : null;
    }
  }
  if (!Object.values(slots).some(series => Object.values(series).some(Number.isFinite))) return null;
  return { at, source: forecast.source, slots };
}

function episodes(slots, kind) {
  const { wet } = limits[kind];
  const events = [];
  for (const [raw, value] of Object.entries(slots ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    if (value == null || value < wet) continue;
    const hour = Number(raw);
    const last = events.at(-1);
    if (last && (hour === last.end || (hour === last.end + 1 && Number.isFinite(slots[last.end])))) {
      last.end = hour + 1;
      last.amount = kind === "wind" ? Math.max(last.amount, value) : last.amount + (hour > last.previous + 1 ? slots[hour - 1] : 0) + value;
      last.previous = hour;
    } else events.push({ start: hour, end: hour + 1, amount: value, previous: hour });
  }
  return events;
}

const covered = (slots, start, end) => {
  for (let hour = start; hour < end; hour++) if (!Number.isFinite(slots?.[hour])) return false;
  return true;
};
const gap = (a, b) => Math.max(0, a.start - b.end, b.start - a.end);
const candidates = (event, events) => {
  const overlap = events.filter(other => Math.min(event.end, other.end) > Math.max(event.start, other.start));
  return overlap.length ? overlap : events.filter(other => gap(event, other) <= MAX_SHIFT && Math.abs(event.start - other.start) <= MAX_SHIFT);
};

export function compareStormSnapshots(before, after, nowLocal, onlyKind) {
  const now = localHour(nowLocal);
  if (!Number.isFinite(now) || !before || !after || after.source !== before.source || after.at <= before.at ||
    after.at - before.at > 36 * HOUR) return [];
  const changes = [];
  for (const [kind, { significant, delta }] of Object.entries(limits)) {
    if (onlyKind && kind !== onlyKind) continue;
    const a = before.slots[kind], b = after.slots[kind];
    const prior = episodes(a, kind), next = episodes(b, kind);
    const useful = event => event.start >= now + 1 && event.start < now + 7 * 24;
    const complete = (start, end) => covered(a, start - 1, end + 1) && covered(b, start - 1, end + 1);
    const clearWindow = event => event.start > now
      && complete(Math.max(now, event.start - MAX_SHIFT), event.end + MAX_SHIFT);
    for (const event of next) {
      if (!useful(event)) continue;
      const matches = candidates(event, prior);
      if (matches.length === 0) {
        if (event.amount >= significant && clearWindow(event)) changes.push({ kind, type: "added", after: event });
        continue;
      }
      if (matches.length !== 1) continue; // A split/merge is not proof of a storm moving.
      const old = matches[0];
      const reverse = candidates(old, next);
      if (reverse.length !== 1 || reverse[0] !== event || old.start < now ||
        !complete(Math.min(old.start, event.start), Math.max(old.end, event.end)) ||
        Math.max(old.amount, event.amount) < significant) continue;
      const shift = event.start - old.start;
      const endShift = event.end - old.end;
      const change = event.amount - old.amount;
      const intensity = Math.abs(change) + 1e-8 >= delta &&
        (kind === "wind" || Math.abs(change) >= 0.30 * Math.max(old.amount, event.amount))
        ? (change > 0 ? "stronger" : "weaker") : null;
      if (Math.abs(shift) >= 3 || Math.abs(endShift) >= 3 || intensity)
        changes.push({ kind, type: "changed", before: old, after: event,
          shift: Math.abs(shift) >= 3 ? shift : 0, endShift: Math.abs(endShift) >= 3 ? endShift : 0, intensity });
    }
    for (const event of prior) {
      if (useful(event) && event.amount >= significant && clearWindow(event) && candidates(event, next).length === 0)
        changes.push({ kind, type: "removed", before: event });
    }
  }
  return changes.sort((a, b) => (a.after ?? a.before).start - (b.after ?? b.before).start);
}

/**
 * Keep one quiet reference per hazard, alongside the most recent run. Check adjacent
 * runs first, and only accumulate drift if the intermediate forecast still identifies
 * one matching episode on both sides. Other hazards do not reset this reference.
 */
export function reviewStormSnapshot(prior, anchors, incoming, nowLocal) {
  if (prior && incoming.at <= prior.at) return { baseline: prior, anchors, changes: [] };
  const changes = [];
  const next = {};
  for (const kind of Object.keys(limits)) {
    const current = { at: incoming.at, source: incoming.source, slots: { [kind]: incoming.slots[kind] } };
    let anchor = anchors?.[kind] ?? (prior && { at: prior.at, source: prior.source, slots: { [kind]: prior.slots[kind] } });
    if (anchor && (anchor.source !== incoming.source || incoming.at - anchor.at > 36 * HOUR)) anchor = null;
    const immediate = compareStormSnapshots(prior, incoming, nowLocal, kind);
    changes.push(...immediate);
    const recentEvents = episodes(prior?.slots[kind], kind);
    const firstEvents = episodes(anchor?.slots[kind], kind);
    const lastEvents = episodes(incoming.slots[kind], kind);
    const ambiguous = recentEvents.some(event => candidates(event, lastEvents).length > 1) ||
      lastEvents.some(event => candidates(event, recentEvents).length > 1);
    const drift = !ambiguous && anchor && prior && anchor.at < prior.at
      ? compareStormSnapshots(anchor, incoming, nowLocal, kind).filter(change => {
          if (change.type !== "changed" || immediate.some(item =>
            (item.after ?? item.before).start === change.after.start)) return false;
          const left = candidates(change.before, recentEvents);
          const right = candidates(change.after, recentEvents);
          if (left.length !== 1 || right.length !== 1 || left[0] !== right[0]) return false;
          const middle = left[0];
          const backwards = candidates(middle, firstEvents);
          const forwards = candidates(middle, lastEvents);
          return backwards.length === 1 && backwards[0].start === change.before.start &&
            forwards.length === 1 && forwards[0].start === change.after.start;
        }) : [];
    changes.push(...drift);
    next[kind] = !anchor || ambiguous || immediate.length || drift.length ? current : anchor;
  }
  return {
    baseline: incoming, anchors: next,
    changes: changes.sort((a, b) => (a.after ?? a.before).start - (b.after ?? b.before).start),
  };
}

const hourFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", timeZone: "UTC" });
const wallTime = hour => hourFormat.format(new Date(hour * HOUR));
export const stormChangeDate = change => new Date((change.after ?? change.before).start * HOUR).toISOString().slice(0, 10);
export function stormChangeText(change) {
  const { kind, type, shift, endShift, intensity, before, after } = change;
  const label = { snow: "Snow", rain: "Rain", wind: "Strong gusts" }[kind];
  const value = n => kind === "wind" ? Math.round(n / 1.609344) + " mph" :
    (kind === "snow" ? (n / 2.54).toFixed(1) : (n / 25.4).toFixed(2)) + " in";
  const amountLabel = kind === "snow" ? " falling snow" : "";
  if (type === "added") return { title: label + " now forecast", detail: wallTime(after.start) + " · " + value(after.amount) + amountLabel };
  if (type === "removed") return { title: label + " no longer forecast", detail: "Previously " + wallTime(before.start) + " · " + value(before.amount) + amountLabel };
  const moving = shift || endShift;
  const edge = shift ? "start" : "end";
  const wording = moving ? " " + (shift ? "starts" : "ends") + " " + Math.abs(moving) + "h " +
    (moving > 0 ? "later" : "earlier") : (intensity === "stronger" ? " forecast increased" : " forecast decreased");
  const timing = moving ? wallTime(before[edge]) + " → " + wallTime(after[edge]) : wallTime(after.start);
  return { title: label + wording, detail: timing + (intensity ? " · " + value(before.amount) + " → " + value(after.amount) + amountLabel : "") };
}

export function localWatchHour(date, timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(date).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":00";
}

const models = new Map([
  ["gfs_seamless", "GFS"], ["ecmwf_ifs025", "ECMWF"], ["icon_seamless", "ICON"],
  ["gem_seamless", "GEM"], ["jma_seamless", "JMA"], ["ukmo_seamless", "UK Met Office"],
]);
const limitsStored = 8, maxNotices = 12;
const checkEvery = 20 * 60_000;

export function mountStormWatch({ panel, badge, announcer, profile, place, placeKey, source, fetchForecast, showDate }) {
  const toggle = panel.querySelector("[data-watch-toggle]");
  const read = panel.querySelector("[data-watch-read]");
  const status = panel.querySelector("[data-watch-status]");
  const list = panel.querySelector("[data-watch-list]");
  const storeKey = "regardless.home.storm-watch.v1:" + profile;
  let checking = null, failed = "", storageIssue = false;
  const prefs = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey));
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  };
  const save = data => {
    try {
      localStorage.setItem(storeKey, JSON.stringify(data));
      storageIssue = false;
      return true;
    } catch {
      storageIssue = true;
      return false;
    }
  };
  const key = () => { const point = place(); return point ? placeKey(point) + "/" + point.timezone : null; };
  const model = () => models.has(source()) ? source() : "gfs_seamless";
  const element = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  function render() {
    const currentKey = key();
    if (!currentKey) { badge.hidden = true; return; }
    const watch = prefs()[currentKey];
    const label = models.get(watch?.model ?? model()) ?? "GFS";
    const unread = watch?.notices.filter(item => !item.read).length ?? 0;
    badge.hidden = !unread;
    badge.parentElement.setAttribute("aria-label", unread ? "Forecast options, unread storm changes" : "Forecast options");
    if (panel.hidden) return;
    toggle.textContent = watch ? "Stop watching" : "Watch " + place().name;
    read.hidden = !unread;
    if (storageIssue) status.textContent = "This browser couldn’t save the watch.";
    else if (!watch) status.textContent = label + " · Checks this place while it’s open. No push alerts.";
    else if (checking?.key === key() && !watch.lastCheck) status.textContent = "Getting a baseline from " + label + "…";
    else if (failed === key()) status.textContent = label + " · No fresh forecast. Will retry while this place is open.";
    else status.textContent = label + " · " + (watch.lastCheck ? "Checked " +
      new Date(watch.lastCheck).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: place().timezone }) :
      "Waiting for the first forecast") + " · Checks while this place is open";
    list.replaceChildren();
    if (!watch) return;
    if (!watch.notices.length) list.append(element("li", watch.baseline ? "No meaningful changes since you started watching." : "The first forecast sets the baseline."));
    for (const item of watch.notices) {
      const copy = stormChangeText(item.change);
      const li = document.createElement("li");
      li.dataset.unread = String(!item.read);
      const body = document.createElement("div");
      body.append(element("strong", copy.title), element("small", copy.detail));
      li.append(body);
      if (stormChangeDate(item.change) >= localWatchHour(new Date(), place().timezone).slice(0, 10)) {
        const button = element("button", "View day");
        button.type = "button";
        button.addEventListener("click", () => {
          const all = prefs(), entry = all[key()]?.notices.find(notice => notice.id === item.id);
          if (entry) { entry.read = true; save(all); }
          render();
          showDate(stormChangeDate(item.change));
        });
        li.append(button);
      }
      list.append(li);
    }
  }

  async function check() {
    const here = key(), selected = place();
    if (!here || !selected) return;
    const watch = prefs()[here];
    if (!watch || checking?.key === here || document.hidden) return;
    if (watch.lastCheck && Date.now() - watch.lastCheck < checkEvery - 60_000) return;
    checking?.controller.abort();
    const job = { key: here, controller: new AbortController() };
    checking = job;
    render();
    try {
      const incoming = stormSnapshot(await fetchForecast(selected, watch.model, job.controller.signal));
      if (checking !== job || here !== key()) return;
      const all = prefs(), current = all[here];
      if (!current || current.enabledAt !== watch.enabledAt) return;
      if (!incoming || incoming.at > Date.now() + HOUR || Date.now() - incoming.at > 90 * 60_000)
        throw new Error("No fresh forecast");
      const revision = reviewStormSnapshot(current.baseline, current.anchors, incoming, localWatchHour(new Date(), selected.timezone));
      const notices = [];
      for (const change of revision.changes) {
        const { title, detail } = stormChangeText(change);
        const fingerprint = title + "/" + detail + "/" + stormChangeDate(change);
        if (current.notices.some(item => item.fingerprint === fingerprint && incoming.at - item.at <= 24 * HOUR)) continue;
        notices.push({ change, at: incoming.at, fingerprint, id: incoming.at + ":" + fingerprint, read: false });
      }
      current.baseline = revision.baseline;
      current.anchors = revision.anchors;
      current.lastCheck = Date.now();
      current.notices = [...notices, ...current.notices].slice(0, maxNotices);
      failed = "";
      if (save(all) && notices.length)
        announcer.textContent = selected.name + ": " + stormChangeText(notices[0].change).title + (notices.length > 1 ? " and " + (notices.length - 1) + " more." : ".");
    } catch {
      if (checking === job && !job.controller.signal.aborted) failed = here;
    } finally {
      if (checking === job) { checking = null; render(); }
    }
  }

  toggle.addEventListener("click", () => {
    const here = key();
    if (!here) return;
    const all = prefs(), existing = all[here];
    if (existing) {
      delete all[here];
      if (checking?.key === here) { checking.controller.abort(); checking = null; }
    } else if (Object.keys(all).length >= limitsStored) {
      status.textContent = "Stop watching another place first (8-place limit).";
      return;
    } else {
      all[here] = { model: model(), enabledAt: Date.now(), baseline: null, lastCheck: null, notices: [] };
    }
    failed = "";
    if (save(all) && !existing) void check();
    render();
  });
  read.addEventListener("click", () => {
    const here = key();
    if (!here) return;
    const all = prefs(), current = all[here];
    if (!current) return;
    current.notices.forEach(item => { item.read = true; });
    save(all);
    toggle.focus({ preventScroll: true });
    render();
  });
  window.addEventListener("storage", event => { if (event.key === storeKey) render(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void check(); });
  setInterval(() => void check(), checkEvery);

  return {
    render,
    placeChanged() {
      if (checking && checking.key !== key()) { checking.controller.abort(); checking = null; }
      render();
      void check();
    },
  };
}
