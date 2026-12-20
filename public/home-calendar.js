import { validWeatherPlace } from "./local-weather-location.js";

const node = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};
const formatDay = date => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
}).format(Date.parse(date + "T12:00:00Z"));
const formatTime = time => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", hour: "numeric", minute: "2-digit",
}).format(Date.parse("2024-01-01T" + time + "Z"));

export function calendarForecastTime(event, time) {
  if (!event || typeof time !== "string") return false;
  let wall = time.slice(0, 13);
  if (/Z$|[+-]\d{2}:\d{2}$/.test(time)) {
    const stamp = Date.parse(time);
    if (!Number.isFinite(stamp)) return false;
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: event.place.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
    }).formatToParts(stamp).map(part => [part.type, part.value]));
    wall = parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour;
  }
  const atHour = event.date + "T" + event.time.slice(0, 2);
  return event.endTime
    ? wall >= atHour && wall + ":00" < event.date + "T" + event.endTime
    : wall === atHour;
}

function upcomingEvents(response) {
  const now = Date.now();
  return (response?.events ?? []).filter(event =>
    Number.isFinite(Date.parse(event.startsAt)) && Date.parse(event.startsAt) >= now && validWeatherPlace(event.place),
  ).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export function mountUpcomingWeather({ panel, read, fetchForecast, show, formatForecast }) {
  const desktop = matchMedia("(min-width: 760px)");
  const list = panel.querySelector("ul");
  let pending;
  async function refresh() {
    pending?.abort();
    if (!desktop.matches) { panel.hidden = true; return; }
    const request = new AbortController();
    pending = request;
    try {
      const events = upcomingEvents(await read(request.signal)).slice(0, 4);
      if (request.signal.aborted) return;
      panel.hidden = !events.length;
      list.replaceChildren();
      const forecasts = new Map();
      for (const event of events) {
        const row = node("li");
        const button = node("button", "", "");
        button.type = "button";
        const forecastLine = node("span", "home-upcoming-forecast", "Checking forecast…");
        button.append(
          node("strong", "", event.title),
          node("span", "", formatDay(event.date) + " · " + formatTime(event.time) + " · " + event.place.name),
          forecastLine,
        );
        button.addEventListener("click", () => { void show(event); });
        row.append(button);
        list.append(row);
        const place = event.place;
        const key = JSON.stringify([place.latitude, place.longitude, place.timezone, place.name, place.elevation]);
        if (!forecasts.has(key)) forecasts.set(key, fetchForecast(place, request.signal));
        void forecasts.get(key).then(data => {
          if (!request.signal.aborted) forecastLine.textContent = formatForecast(data, event);
        }).catch(() => { if (!request.signal.aborted) forecastLine.textContent = "Forecast unavailable"; });
      }
    } catch { if (!request.signal.aborted) panel.hidden = true; }
  }
  desktop.addEventListener("change", () => { void refresh(); });
  return { refresh };
}

export function mountHomeCalendar({ button, dialog, read, save, remove, search, current, show, changed, onPlaceNeeded }) {
  const title = dialog.querySelector("h2");
  const mobile = matchMedia("(max-width: 759px)");
  const list = dialog.querySelector("[data-calendar-list]");
  const status = dialog.querySelector("[data-calendar-status]");
  const form = dialog.querySelector("form");
  const saveButton = form.querySelector('button[type="submit"]');
  const back = form.querySelector("[data-calendar-back]");
  const add = dialog.querySelector("[data-calendar-add]");
  const placeLabel = dialog.querySelector("[data-calendar-place]");
  const lookupForm = dialog.querySelector("[data-calendar-lookup]");
  const searchText = lookupForm.querySelector("input");
  const options = dialog.querySelector("[data-calendar-matches]");
  const buttonPlace = dialog.querySelector("[data-calendar-edit-place]");
  const inputTitle = form.elements.namedItem("title");
  const date = form.elements.namedItem("date");
  const time = form.elements.namedItem("time");
  const endTime = form.elements.namedItem("endTime");
  const repeat = form.elements.namedItem("repeat");
  const weekdays = form.querySelector("[data-calendar-weekdays]");
  const endField = form.querySelector("[data-calendar-end-field]");
  const endToggle = form.querySelector("[data-calendar-end-toggle]");
  const selectedWeekdays = () => [...weekdays.querySelectorAll('input:checked')].map(input => Number(input.value));
  const updateEnd = () => {
    const active = !endField.hidden;
    endTime.required = active;
    endTime.disabled = !active;
    endToggle.setAttribute("aria-expanded", String(active));
    endToggle.setAttribute("aria-label", active ? "Remove end time" : "Set end time");
    endToggle.title = active ? "Remove end time" : "Set end time";
    endToggle.textContent = active ? "−" : "+";
  };
  endToggle.addEventListener("click", () => {
    endField.hidden = !endField.hidden;
    if (endField.hidden) endTime.value = "";
    updateEnd();
    if (!endField.hidden) endTime.focus();
  });
  const updateRepeat = () => { weekdays.hidden = repeat.value !== "weekly"; };
  repeat.addEventListener("change", updateRepeat);
  let place, searchController, requestController, serial = 0;
  const say = message => { status.textContent = message; };
  const selectPlace = value => {
    place = validWeatherPlace(value);
    placeLabel.textContent = place ? [place.name, place.region].filter(Boolean).join(", ") : "Choose a place";
    lookupForm.hidden = true;
    options.replaceChildren();
    saveButton.disabled = !place;
  };
  const mode = editing => {
    title.textContent = editing ? "New event" : mobile.matches ? "Upcoming" : "Calendar";
    form.hidden = editing === false;
    add.hidden = editing;
    list.hidden = editing;
    lookupForm.hidden = true;
    options.replaceChildren();
    say("");
  };
  const reload = async () => {
    requestController?.abort();
    const request = new AbortController();
    requestController = request;
    const generation = ++serial;
    list.replaceChildren();
    say("Loading…");
    try {
      const response = await read(request.signal);
      if (request.signal.aborted || generation !== serial) return;
      const upcoming = upcomingEvents(response);
      say(upcoming.length ? "" : "No upcoming events");
      for (const event of upcoming) {
        const row = node("li", "home-calendar-event");
        const select = node("button", "home-calendar-event-main");
        select.type = "button";
        const range = event.endTime ? formatTime(event.time) + "–" + formatTime(event.endTime) : formatTime(event.time);
        const cycle = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" }[event.repeat?.frequency];
        select.append(node("strong", "", event.title), node("span", "", [formatDay(event.date), range, event.place.name, cycle].filter(Boolean).join(" · ")));
        select.addEventListener("click", () => {
          dialog.close();
          void show(event);
        });
        row.append(select);
        if (remove) {
          const drop = node("button", "home-calendar-remove");
          drop.type = "button";
          const verb = (event.repeat ? "Remove series: " : "Remove ") + event.title;
          drop.setAttribute("aria-label", verb);
          drop.title = verb;
          drop.textContent = "×";
          drop.addEventListener("click", async () => {
            if (drop.dataset.confirm !== "yes") {
              drop.dataset.confirm = "yes";
              drop.setAttribute("aria-label", "Confirm removal of " + event.title);
              drop.title = "Confirm removal";
              say(event.repeat ? "Tap × again to remove the whole series." : "Tap × again to remove.");
              return;
            }
            drop.disabled = true;
            try {
              await remove(event.id, request.signal);
              changed?.();
              if (!request.signal.aborted) await reload();
            } catch { if (!request.signal.aborted) say("Couldn’t remove event."); }
            finally { drop.disabled = false; }
          });
          row.append(drop);
        }
        list.append(row);
      }
    } catch { if (!request.signal.aborted && generation === serial) say("Couldn’t load calendar."); }
  };
  function openManager() {
    if (!dialog.open) dialog.showModal();
    mode(false);
    add.focus();
    void reload();
  }
  button?.addEventListener("click", openManager);
  dialog.addEventListener("close", () => {
    requestController?.abort();
    searchController?.abort();
  });
  function openNew(prefill = {}) {
    if (!dialog.open) dialog.showModal();
    const defaults = current();
    ++serial;
    mode(true);
    form.reset();
    date.value = prefill.date ?? defaults.date ?? "";
    date.min = prefill.date ? "" : defaults.today ?? "";
    if (!prefill.date && date.value && date.min && date.value < date.min) date.value = date.min;
    time.value = prefill.time ?? "";
    endTime.value = prefill.endTime ?? "";
    endField.hidden = !endTime.value;
    updateEnd();
    updateRepeat();
    selectPlace(prefill.place ?? defaults.place);
    inputTitle.focus();
  }
  add.addEventListener("click", () => openNew());
  back.addEventListener("click", () => { mode(false); add.focus(); void reload(); });
  buttonPlace.addEventListener("click", () => {
    if (!search && !place) { dialog.close(); onPlaceNeeded?.(); return; }
    lookupForm.hidden = !lookupForm.hidden;
    if (!lookupForm.hidden) searchText.focus();
  });
  lookupForm.addEventListener("submit", async e => {
    e.preventDefault();
    const query = searchText.value.trim();
    if (query.length < 2) return;
    searchController?.abort();
    const searchRequest = new AbortController();
    searchController = searchRequest;
    options.replaceChildren();
    say("Finding places…");
    try {
      const matches = (await search(query, searchRequest.signal)).map(validWeatherPlace).filter(Boolean).slice(0, 6);
      if (searchRequest.signal.aborted) return;
      say(matches.length ? "" : "No matching places");
      for (const option of matches) {
        const control = node("button", "home-calendar-option", [option.name, option.region].filter(Boolean).join(", "));
        control.type = "button";
        control.addEventListener("click", () => { selectPlace(option); buttonPlace.focus(); });
        options.append(control);
      }
    } catch { if (!searchRequest.signal.aborted) say("Couldn’t find places."); }
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (!place || saveButton.disabled) return;
    const request = new AbortController();
    requestController = request;
    saveButton.disabled = back.disabled = true;
    say("");
    try {
      const { name, region, latitude, longitude, timezone } = place;
      const { event } = await save({
        title: inputTitle.value.trim(), date: date.value, time: time.value,
        place: { name, region, latitude, longitude, timezone },
        ...(!endField.hidden && endTime.value ? { endTime: endTime.value } : {}),
        ...(repeat.value ? {
          repeat: { frequency: repeat.value, ...(repeat.value === "weekly" && selectedWeekdays().length ? { weekdays: selectedWeekdays() } : {}) },
        } : {}),
      }, request.signal);
      if (request.signal.aborted) return;
      dialog.close();
      changed?.();
      void show(event);
    } catch (error) {
      if (!request.signal.aborted) say(error?.message || "Couldn’t save event.");
    } finally { back.disabled = false; saveButton.disabled = !place; }
  });
  return { openNew, openManager };
}
