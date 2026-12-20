const forecastModels = [
  ["auto", "Auto"],
  ["blend", "Blend"],
  ["gfs_seamless", "GFS"],
  ["ecmwf_ifs025", "ECMWF"],
  ["icon_seamless", "ICON"],
  ["gem_seamless", "GEM"],
  ["jma_seamless", "JMA"],
  ["ukmo_seamless", "UK Met Office"],
];
const observedSets = [
  ["auto", "Auto"],
  ["station", "Station"],
  ["era5", "ERA5"],
];

export function mountHomeSources(profile, change, initial = {}) {
  const panel = document.getElementById("home-sources");
  const storageKey = "regardless.home.weather-sources.v1:" + profile;
  const local = document.documentElement.dataset.runtime !== "browser";
  const published = local ? [["weather-gov", "Weather.gov"]] : [];
  const siteId = id => /^site-[a-z0-9][a-z0-9_-]{0,79}$/.test(id ?? "");
  const allowed = (group, id) => options[group].has(id) || group === "forecastSource" && siteId(id);
  const options = { forecastSource: new Map([...forecastModels, ...published]), observationSource: new Map(observedSets) };
  const value = { forecastSource: "auto", observationSource: "auto" };
  const buttons = new Map();
  try {
    const prior = JSON.parse(localStorage.getItem(storageKey));
    for (const key of Object.keys(options)) if (allowed(key, prior?.[key])) value[key] = prior[key];
  } catch {
    // An unrecognized preference should never prevent showing the forecast.
  }

  for (const key of Object.keys(options)) if (allowed(key, initial[key])) value[key] = initial[key];

  function update() {
    for (const [button, [key, id]] of buttons) button.setAttribute("aria-pressed", String(value[key] === id));
  }

  function add(key, id, label) {
    const host = panel.querySelector("[data-source-options=" + key + "]");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      if (value[key] === id) return;
      value[key] = id;
      try { localStorage.setItem(storageKey, JSON.stringify(value)); }
      catch { /* The pick still works for this tab. */ }
      update();
      change(key);
    });
    buttons.set(button, [key, id]);
    host.append(button);
    return button;
  }

  for (const [key, entries] of Object.entries(options)) {
    for (const [id, label] of entries) add(key, id, label);
  }
  function setPageSources(pageSources, checks = []) {
    const note = panel.querySelector("[data-publisher-status]");
    if (note) {
      const attempted = Array.isArray(checks) ? checks.filter(item => item?.state !== "unsupported") : [];
      const ready = attempted.filter(item => item.state === "ready").length;
      note.hidden = !local || checks !== null && attempted.length === 0;
      note.textContent = checks === null ? "Checking public forecast sites…" : ready + " of " + attempted.length + " public forecast sites available";
      if (attempted.length) note.title = attempted.map(item => item.label + ": " + (item.recoveryQueued ? "repair queued" : item.state)).join(" • ");
    }
    for (const [button, [key, id]] of buttons) {
      if (key === "forecastSource" && siteId(id)) { buttons.delete(button); button.remove(); }
    }
    let found = false;
    for (const item of Array.isArray(pageSources) ? pageSources.slice(0, 24) : []) {
      if (!siteId(item?.id) || typeof item.label !== "string") continue;
      found ||= item.id === value.forecastSource;
      add("forecastSource", item.id, item.label.slice(0, 42));
    }
    if (siteId(value.forecastSource) && !found) {
      const unavailable = add("forecastSource", value.forecastSource, "Site archive unavailable");
      unavailable.disabled = true;
    }
    update();
  }
  setPageSources([]);
  return {
    setPageSources,
    query: () => ({ ...value }),
    key: () => value.forecastSource + ":" + value.observationSource,
  };
}

