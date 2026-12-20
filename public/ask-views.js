import { renderSameDateWeather, temp } from "./same-date-weather.js";
import { showPublicWeather } from "./ask-public-weather.js";
import { showForecastBlend } from "./ask-forecast-blend.js";
import { showTrustRules } from "./ask-trust-rules.js";
import { showForecastView } from "./ask-forecast-views.js";
/** Static, typed views used by typed and spoken turns. No generated markup or arbitrary commands. */
import { describeGarment } from "./garment-description.js";
import { reportIcon } from "./report-art.js";
import { renderCustomReport } from "./ask-report.js";
import { activeProfile, pencilIcon } from "./household.js";
import { renderAskWeatherStage } from "./ask-weather-stage.js";
import { askCalendarDate } from "./ask-context.js";
const phases = {
  "new-moon": "New moon",
  "waxing-crescent": "Waxing crescent",
  "first-quarter": "First quarter",
  "waxing-gibbous": "Waxing gibbous",
  "full-moon": "Full moon",
  "waning-gibbous": "Waning gibbous",
  "last-quarter": "Last quarter",
  "waning-crescent": "Waning crescent",
};
const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const nearTime = (zone, time) =>
  new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(time));
export const todayAt = (zone) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dateLabel = (date) =>
  new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(
    new Date(date + "T12:00:00Z"),
  );
const shift = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
function tag(name, text, className) {
  const el = document.createElement(name);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function act(label, fn, secondary = true) {
  const el = tag("button", label, secondary ? "secondary" : "");
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
function cardStats(target, items) {
  const row = tag("div", undefined, "voice-stat-grid");
  for (const [label, value] of items) {
    const el = tag("div");
    el.append(tag("small", label), tag("strong", value));
    row.append(el);
  }
  target.append(row);
}
function route(target, label, path, location) {
  const link = tag("a", label);
  link.href =
    "./" +
    path +
    "?" +
    new URLSearchParams({ latitude: location.latitude, longitude: location.longitude, timezone: location.timezone, place: location.name });
  target.append(link);
}
export { viewMode } from "./ask-view-intent.js";
export function paintWeather(scene, target, meta) {
  target.hidden = !meta;
  if (meta) renderAskWeatherStage(target, meta);
  else target.replaceChildren();
  renderAskWeatherStage(scene, meta ? { ...meta, caption: "", detail: "" } : { condition: "neutral", isDay: false });
}
function conditionOf(weather, value, metric) {
  const text = String(weather?.condition ?? "")
    .normalize("NFKC")
    .toLowerCase();
  if (/\b(snow|flurr|sleet)/.test(text)) return "snow";
  if (/\b(rain|drizzle|thunder|showers)/.test(text)) return "rain";
  if (/\b(fog|mist|haze)\b/.test(text)) return "fog";
  if (/\bpartly\b|\bpartly cloudy\b/.test(text)) return "partly-cloudy";
  if (/\b(cloud|overcast)/.test(text)) return "cloudy";
  if (/\b(sunny|clear)\b/.test(text)) return "sunny";
  if (/\b(windy|strong winds)\b/.test(text) || (metric === "wind_speed_10m" && value >= 35)) return "wind";
  return "neutral";
}
const dateTime = (zone) => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(now);
};
function requestedTime(text) {
  const m = /\b(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i.exec(text);
  if (m) {
    const hour = Number(m[1]);
    if (hour < 1 || hour > 12) return undefined;
    return String((hour % 12) + (m[3].toLowerCase().startsWith("p") ? 12 : 0)).padStart(2, "0") + ":" + (m[2] ?? "00");
  }
  const exact = /\b(?:at\s+)([01]\d|2[0-3]):([0-5]\d)\b/i.exec(text);
  return exact ? exact[1] + ":" + exact[2] : undefined;
}
function formatMetric(metric, value) {
  if (metric === "temperature_2m") return n.format(value * 1.8 + 32) + " °F";
  if (metric === "wind_speed_10m") return n.format(value / 1.609344) + " mph";
  return n.format(value) + " mm";
}
export async function answerView(
  mode,
  { text, date, location, signal, fetchData, startAnswer, body, weather, review, replaceAnswer, expandedFollowup = false, allowDraftModel = false },
) {
  if (mode === "public-weather" || mode === "saved-public-weather")
    return showPublicWeather(mode, { text, signal, fetchData, startAnswer, body });
  if (mode === "forecast-blend") return showForecastBlend({ location, signal, fetchData, startAnswer, body, text });
  if (mode === "forecast-trust" || mode === "configure-trust")
    return showTrustRules(mode, { signal, fetchData, startAnswer, body, review, text });
  if (["forecast-now", "forecast-week", "forecast-sources", "forecast-notices", "forecast-watch"].includes(mode))
    return showForecastView(mode, {
      location,
      signal,
      fetchData,
      startAnswer,
      body,
      review,
      replaceAnswer,
      text,
      date,
      clock: requestedTime(text),
    });
  const { latitude, longitude, timezone } = location,
    today = todayAt(timezone);
  const q = new URLSearchParams({ latitude, longitude, timezone, date });
  if (mode === "same-date-weather") {
    const selectedDate = date <= today ? date : today;
    const options = new URLSearchParams({ latitude, longitude, timezone, date: selectedDate });
    const [comparison, latest] = await Promise.all([
      fetchData("homeWeatherAnniversaries?" + options, signal),
      selectedDate === today ? fetchData("homeForecast?" + options, signal).catch(() => null) : null,
    ]);
    if (signal.aborted) return;
    const current = latest?.days?.find((entry) => entry.date === selectedDate);
    const typical = comparison.decade.high;
    const sentence =
      current && Number.isFinite(current.high)
        ? "Today’s forecast high is " +
          temp(current.high) +
          (typical.count ? "; the 10-year average high for this date is " + temp(typical.value) + "." : ".")
        : "Here’s the estimated weather for the same calendar date in earlier years.";
    startAnswer("PAST WEATHER", dateLabel(selectedDate) + " in " + location.name, sentence);
    renderSameDateWeather(body, comparison);
    return;
  }
  if (mode === "source") {
    startAnswer(
      "SOURCE STUDIO",
      "Bring in a source",
      "Paste a link or open the right connector. Nothing gets fetched until you choose and review it.",
    );
    route(body, "Open Source Studio ↗", "source-studio.html", location);
    return;
  }
  if (mode === "sky") {
    const day = await fetchData("astronomyDay?" + q, signal);
    if (signal.aborted) return;
    const rise = day.sunriseAt ? nearTime(timezone, day.sunriseAt) : "no sunrise",
      set = day.sunsetAt ? nearTime(timezone, day.sunsetAt) : "no sunset";
    const moon = phases[day.moon?.phase] ?? "Moon unavailable";
    const requested = /\bsunset|sun set\b/i.test(text)
      ? `Sunset is ${set}.`
      : /\bsunrise|sun rise\b/i.test(text)
        ? `Sunrise is ${rise}.`
        : /\bmoon\b/i.test(text)
          ? `${moon}, ${Math.round(day.moon.illuminationFraction * 100)} percent illuminated at local noon.`
          : `Sunrise is ${rise}. Sunset is ${set}.`;
    startAnswer("SKY CALENDAR", dateLabel(date), requested);
    cardStats(body, [
      ["Sunrise", rise],
      ["Sunset", set],
      ["Moon", moon],
      ["Illuminated", Math.round(day.moon.illuminationFraction * 100) + "%"],
    ]);
    body.append(tag("p", "Calculated for " + location.name + ". This isn’t an observation of the weather.", "muted"));
    weather({
      condition: "neutral",
      isDay: !/moon|sunset/i.test(text),
      caption: "Sky calendar illustration",
      detail: dateLabel(date) + " · calculated ephemeris",
    });
    return;
  }
  if (mode === "aurora") {
    const dated = Boolean(askCalendarDate(text, today) || expandedFollowup),
      past = date < today;
    if (past) {
      const [observations, forecasts] = await Promise.all([
        fetchData("auroraObservations?" + q, signal),
        fetchData("savedAuroraOutlooks?" + q, signal),
      ]);
      if (signal.aborted) return;
      startAnswer(
        "AURORA HISTORY",
        dateLabel(date),
        `${observations.observations.length} personal observations and ${forecasts.forecasts.length} saved NOAA outlooks for this date.`,
      );
      cardStats(body, [
        ["Seen", String(observations.observations.filter((x) => x.sighting === "seen").length)],
        ["Saved outlooks", String(forecasts.forecasts.length)],
      ]);
      for (const entry of observations.observations.slice(0, 4))
        body.append(
          tag(
            "p",
            nearTime(timezone, entry.observedAt) + " · " + { seen: "Seen", "not-seen": "Not seen", uncertain: "Uncertain" }[entry.sighting],
            "muted",
          ),
        );
      return;
    }
    if (dated && date !== today) {
      startAnswer(
        "AURORA OUTLOOK",
        dateLabel(date),
        "The available NOAA source is a short-range outlook, not an aurora forecast for that future date.",
      );
      return;
    }
    const data = await fetchData("auroraOutlook?" + q, signal);
    if (signal.aborted) return;
    startAnswer(
      "NOAA · OVATION",
      "Aurora outlook",
      `NOAA’s overhead model signal is ${data.overheadModelPct} percent at the nearest grid cell. That isn’t your chance of seeing aurora.`,
    );
    cardStats(body, [
      ["Overhead model", data.overheadModelPct + "%"],
      ["Valid at", nearTime(timezone, data.validAt)],
    ]);
    weather({
      condition: data.overheadModelPct >= 15 ? "aurora" : "neutral",
      isDay: false,
      caption: "Aurora outlook · illustrated",
      detail: "NOAA OVATION · " + location.name,
    });
    return;
  }
  if (mode === "trails" || mode === "grooming") {
    const query = new URLSearchParams({ kind: mode === "grooming" ? "grooming" : "condition" });
    const [user, feed] = await Promise.all([
      fetchData("sportsReports?" + query, signal),
      mode === "grooming" ? fetchData("groomingFeedReports", signal).catch(() => ({ reports: [] })) : null,
    ]);
    if (signal.aborted) return;
    const all = [...user.reports, ...(feed?.reports ?? [])].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const explicitDate = askCalendarDate(text, today);
    const reports = explicitDate
      ? all.filter((r) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(r.occurredAt)) === explicitDate)
      : all;
    const heading = mode === "grooming" ? "Saved grooming reports" : "Saved trail reports";
    startAnswer(
      "FIELD NOTES",
      heading,
      reports.length
        ? `${reports.length} reports matched in your local archive. These aren’t live conditions.`
        : "Nothing matched in your local archive.",
    );
    for (const item of reports.slice(0, 5)) {
      const row = tag("p");
      row.append(
        tag("strong", item.name + " · "),
        tag(
          "span",
          [
            item.status,
            item.crowds?.trail ? "Trail " + item.crowds.trail : "",
            item.crowds?.parking ? "Parking " + item.crowds.parking.replaceAll("-", " ") : "",
            item.sourceLabel,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
      body.append(row);
    }
    route(body, "Open Trail Reports ↗", "sports.html", location);
    return;
  }
  if (mode === "forecast") {
    const metric = /\bwind\w*\b/i.test(text) ? "wind_speed_10m" : /\b(rain|precip\w*)\b/i.test(text) ? "precipitation" : "temperature_2m";
    q.set("metric", metric);
    if (date < today || date > shift(today, 4)) {
      startAnswer("FORECAST", dateLabel(date), "This forecast view covers today through four days ahead.");
      return;
    }
    const data = await fetchData("weatherDay?" + q, signal);
    if (signal.aborted) return;
    const candidates = (data.series ?? []).filter(
      (s) => s.kind !== "station" && s.kind !== "reanalysis" && Array.isArray(s.points) && s.points.some((p) => Number.isFinite(p.value)),
    );
    const provider =
      candidates.find((item) => item.id === "weather-gov") ?? candidates.find((item) => item.id === "gfs_seamless") ?? candidates[0];
    if (!provider) {
      startAnswer("FORECAST", dateLabel(date), "No forecast readings are available for that date.");
      return;
    }
    const points = provider.points.filter((p) => Number.isFinite(p.value));
    const goal = requestedTime(text) ?? (date === today ? dateTime(timezone) : "12:00");
    const at = (point) =>
      new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone }).format(
        new Date(point.time),
      );
    const minute = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const pick = [...points].sort((a, b) => Math.abs(minute(at(a)) - minute(goal)) - Math.abs(minute(at(b)) - minute(goal)))[0];
    const src = provider.label ?? provider.id ?? "Forecast source";
    const condition = conditionOf(pick.weather, pick.value, metric);
    const type = { temperature_2m: "Temperature", wind_speed_10m: "Wind", precipitation: "Precipitation" };
    startAnswer(
      "FORECAST · " + src,
      dateLabel(date),
      `${src} predicts ${formatMetric(metric, pick.value)} around ${nearTime(timezone, pick.time)}.`,
    );
    const range = points.map((p) => p.value);
    cardStats(body, [
      [type[metric], formatMetric(metric, pick.value)],
      ["Forecast hour", nearTime(timezone, pick.time)],
      ["Day low", formatMetric(metric, Math.min(...range))],
      ["Day high", formatMetric(metric, Math.max(...range))],
    ]);
    weather({
      condition,
      isDay: pick.weather?.daylight ? pick.weather.daylight !== "night" : at(pick) >= "06:00" && at(pick) < "19:00",
      caption: condition === "neutral" ? "Condition not reported" : (pick.weather?.condition ?? type[metric]),
      detail: src + " · " + nearTime(timezone, pick.time),
    });
    return;
  }
  if (mode === "draft") {
    const planned = await fetchData("draftObservation", signal, {
      question: text.replace(/^(?:please )?(?:record|log|save|note)(?: that)?\s+/i, ""),
      ...(allowDraftModel ? { allowCloud: true } : {}),
    });
    if (signal.aborted) return;
    const useDate = date;
    const time = requestedTime(text) ?? (useDate === today ? dateTime(timezone) : undefined);
    const clock = time ?? "";
    if (Array.isArray(planned.drafts)) {
      const count = planned.drafts.length;
      startAnswer("FIELD NOTES · DRAFT", count === 1 ? "Outfit note" : "What you wore", "A separate note for each person.");
      return renderHouseholdDraft(
        planned.drafts,
        body,
        fetchData,
        { latitude, longitude, timezone, localTime: useDate + "T" + clock },
        { validTime: !!clock && useDate <= today, allowTime: useDate <= today, review, place: location.name },
      );
    }
    const draft = planned.draft;
    startAnswer("DRAFT · NOT SAVED", "Weather observation", draft.notes);
    const payload = {
      ...draft,
      kind: "observation",
      id: crypto.randomUUID(),
      latitude,
      longitude,
      timezone,
      localTime: useDate + "T" + clock,
      measurements: draft.measurements ?? {},
    };
    return renderRecordDraft(payload, body, fetchData, {
      validTime: !!clock && useDate <= today,
      allowTime: useDate <= today,
      review,
      place: location.name,
    });
  }
  if (mode === "reports") {
    const list = await fetchData("customReports", signal);
    if (signal.aborted) return;
    startAnswer(
      "CUSTOM REPORTS",
      "Your saved reports",
      list.length ? `${list.length} recent reports in your private archive.` : "No custom reports saved yet.",
    );
    const chooser = tag("input");
    chooser.type = "file";
    chooser.accept = ".json,application/json";
    chooser.hidden = true;
    const message = tag("p", "", "muted");
    message.setAttribute("role", "status");
    const openTemplate = act("Open report template", () => chooser.click());
    chooser.addEventListener("change", async () => {
      const file = chooser.files?.[0];
      chooser.value = "";
      if (!file) return;
      openTemplate.disabled = true;
      try {
        if (file.size > 32_768) throw new Error("Choose a JSON report template under 32 KiB.");
        const { spec } = await fetchData("previewCustomReport", signal, JSON.parse(await file.text()));
        if (signal.aborted) return;
        const id = crypto.randomUUID();
        const form = tag("div");
        body.prepend(form);
        renderCustomReport(form, spec, {
          onSave: (values) => fetchData("saveCustomReport", undefined, { id, spec, values }),
        });
        message.textContent = "";
      } catch (error) {
        if (!signal.aborted) message.textContent = error instanceof Error ? error.message : "Couldn’t open this template.";
      } finally {
        openTemplate.disabled = false;
      }
    });
    body.append(openTemplate, chooser, message);
    for (const entry of list.slice(0, 8)) {
      const card = tag("div", undefined, "ask-board-block");
      card.append(tag("h3", entry.spec.title));
      cardStats(
        card,
        entry.spec.fields
          .filter((field) => Object.hasOwn(entry.values, field.id))
          .slice(0, 8)
          .map((field) => [field.label, String(entry.values[field.id]) + (field.unit ? " " + field.unit : "")]),
      );
      body.append(card);
    }
    return;
  }
  if (mode === "checkins") {
    const list = await fetchData("askCheckins", signal);
    if (signal.aborted) return;
    startAnswer(
      "CHECK-INS",
      "Your check-ins",
      list.length ? `${list.length} saved check-ins. Due items stay here until you mark them done.` : "No check-ins saved yet.",
    );
    for (const item of list.slice(0, 15)) {
      const row = tag("p", item.label + " · " + new Date(item.dueAt).toLocaleString() + " ");
      const done = act("Done", async () => {
        done.disabled = true;
        try {
          const next = await fetchData("finishAskCheckin", undefined, { id: item.id, dueAt: item.dueAt });
          row.textContent = next?.dueAt ? "Next: " + new Date(next.dueAt).toLocaleString() : "Completed. " + item.label;
        } catch (error) {
          row.append(tag("span", error.message));
          done.disabled = false;
        }
      });
      row.append(done);
      body.append(row);
    }
    return;
  }
  if (mode === "checkin") {
    const time = requestedTime(text);
    if (!time || !askCalendarDate(text, today)) {
      startAnswer(
        "CHECK-IN DRAFT",
        "When should I check in?",
        "Include a day and time, for example: “Remind me to check the snow tomorrow at 8 AM.”",
      );
      return;
    }
    const label = text
      .replace(/^(?:remind me to|schedule(?: a)?|set up(?: a)?)\s*/i, "")
      .replace(/\b(today|tomorrow|\d{4}-\d{2}-\d{2})\b.*$/i, "")
      .trim()
      .replace(/[.,!?]+$/, "");
    const localTime = date + "T" + time;
    startAnswer("DRAFT · NOT SAVED", "Check in " + dateLabel(date), label || "Check in");
    cardStats(body, [
      ["Local time", time],
      ["Time zone", timezone],
    ]);
    const repeat = /\b(?:daily|every day)\b/i.test(text) ? "daily" : /\b(?:weekly|every week)\b/i.test(text) ? "weekly" : undefined;
    const id = crypto.randomUUID(),
      feedback = tag("p", undefined, "muted");
    const save = act(
      "Schedule check-in",
      async () => {
        save.disabled = true;
        try {
          await fetchData("saveAskCheckin", undefined, {
            id,
            label: label || "Check in",
            localTime,
            timezone,
            ...(repeat ? { repeat } : {}),
          });
          feedback.textContent = "Saved in your check-in list. Open the app to see what’s due; this doesn’t schedule a background notification.";
        } catch (error) {
          feedback.textContent = error.message;
          save.disabled = false;
        }
      },
      false,
    );
    body.append(save, feedback);
    return;
  }
}
/** A field note is a visual receipt for a conversation, not a form. */
export function renderRecordDraft(payload, body, fetchData, options = {}) {
  return renderDraftBoard([{ name: "You", draft: payload, id: payload.id }], body, payload, options, (rows) => {
    const { draft, clothing } = rows[0];
    return fetchData("savePersonalWeather", undefined, { ...corrected(draft, clothing), localTime: payload.localTime });
  });
}
export function renderHouseholdDraft(drafts, body, fetchData, context, options = {}) {
  if (typeof options === "boolean") options = { validTime: options };
  return renderDraftBoard(
    drafts.map((row) => ({ ...row, id: crypto.randomUUID() })),
    body,
    context,
    options,
    (rows) =>
      fetchData("saveHouseholdObservations", undefined, {
        ...context,
        entries: rows.map(({ profileId, draft, clothing, id }) => ({ ...corrected(draft, clothing), profileId, id })),
      }),
  );
}
function corrected(draft, clothing) {
  const notes = draft.clothing && clothing !== draft.clothing ? draft.notes?.replace(draft.clothing, () => clothing) : draft.notes;
  return { ...draft, notes, ...(clothing ? { clothing } : {}) };
}
const portableShapes = {
  shell: ["M27 26 45 16h10l18 10 17 34-13 7-9-16v35H32V51l-9 16-13-7Z", "M45 16 39 22l11 15 11-15-6-6M50 37v49M39 60l6-7m16 7-6-7"],
  fleece: ["M29 28 41 21q9 9 18 0l12 7 14 34-12 5-7-19v37H34V48l-7 19-12-5Z", "M41 21q1 13 9 13t9-13M37 74h26m-41-16 6 3m50-3-6 3"],
  vest: ["M37 21 45 16l5 13 5-13 8 5 12 6q-6 14 3 23v34H32V50q9-9 3-23Z", "M50 29v55M38 61l7-7m17 7-7-7"],
  base: ["M29 27 42 20q8 8 16 0l13 7 16 11-8 14-13-7v38H34V45l-13 7-8-14Z", "M42 20q1 13 8 13t8-13M35 75h30"],
  pants: ["M33 17h34l7 70H57l-7-46-7 46H26Z", "M33 28h34M40 29l-6 12m26-12 6 12"],
  beanie: ["M22 64v-5q0-27 26-32 28 0 30 32v5l5 6v12H17V70Z", "M19 66h62M38 61q-2-18 8-30m16 30q2-18-8-30"],
  gloves: [
    "M31 77 22 58q-3-6 2-9 4-2 9 5l-2-24q0-5 4-5t6 7l3 10 1-18q0-6 5-6t5 6l2 17 3-15q1-5 5-4t4 6l-1 25q0 14-5 24Z",
    "M32 69h34M32 78h31",
  ],
  boots: ["M36 22h27l-2 36q6 9 17 9 13 0 13 8v8H19V69l13-11Z", "M36 36h24m-25 9h24m-25 9h23M21 75h68"],
};
function garmentSketch(clothing) {
  const scene = tag("div", undefined, "ask-field-sketch");
  scene.setAttribute("aria-hidden", "true");
  const recipe = describeGarment(clothing);
  const drawing = portableShapes[recipe.garment];
  if (!drawing) {
    const emblem = reportIcon("note");
    if (emblem) scene.append(emblem);
    return scene;
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("focusable", "false");
  if (/^#[0-9a-f]{6}$/i.test(recipe.color ?? "")) svg.style.setProperty("--garment-ink", recipe.color);
  drawing.forEach((line, index) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", line);
    path.setAttribute("class", index ? "ask-field-seams" : "ask-field-shape");
    svg.append(path);
  });
  scene.append(svg);
  return scene;
}
function renderDraftBoard(items, body, context, { validTime = true, allowTime = false, review, place } = {}, write) {
  const sheet = tag("section", undefined, "ask-field-sheet");
  const meta = tag("div", undefined, "ask-field-meta");
  const instant = context.localTime?.split("T") ?? [];
  const parsed = Date.parse((instant[0] ?? "") + "T12:00:00Z");
  let dateLabelNode, dayLabel;
  if (Number.isFinite(parsed)) {
    dayLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(parsed);
    dateLabelNode = tag("time", [dayLabel, instant[1]].filter(Boolean).join(" · "));
    dateLabelNode.dateTime = context.localTime;
    meta.append(dateLabelNode);
  }
  if (place) meta.append(tag("span", place));
  if (meta.childElementCount) sheet.append(meta);
  const list = tag("div", undefined, "ask-field-people");
  sheet.append(list);
  const rows = items.map((item) => ({ ...item, clothing: item.draft.clothing ?? "" }));
  let state = "draft";
  function draw() {
    list.replaceChildren(
      ...rows.map((row) => {
        const panel = tag("article", undefined, "ask-field-person");
        const copy = tag("div", undefined, "ask-field-detail");
        const sub = tag("h3", row.name);
        const caption = tag("p", row.clothing || row.draft.activity || "Weather observation", "ask-field-caption");
        copy.append(sub, caption);
        if (row.clothing && state === "draft" && validTime) {
          const edit = act(
            undefined,
            () => {
              const input = tag("input", undefined, "ask-field-correction");
              input.type = "text";
              input.maxLength = 300;
              input.value = row.clothing;
              input.setAttribute("aria-label", "Clothing for " + row.name);
              line.replaceWith(input);
              input.focus();
              input.select();
              let completed = false;
              const finish = (keep, focus) => {
                if (completed) return;
                completed = true;
                if (state !== "draft") return;
                if (keep && input.value.trim()) row.clothing = input.value.trim();
                draw();
                if (focus)
                  Array.from(list.querySelectorAll("button"))
                    .find((b) => b.getAttribute("aria-label") === "Edit outfit for " + row.name)
                    ?.focus();
              };
              input.addEventListener("blur", () => finish(true, false));
              input.addEventListener("keydown", (event) => {
                if (event.key === "Enter" || event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  finish(event.key === "Enter", true);
                }
              });
            },
            false,
          );
          edit.className = "ask-field-pencil";
          edit.setAttribute("aria-label", "Edit outfit for " + row.name);
          edit.append(pencilIcon());
          const line = tag("div", undefined, "ask-field-outfit-line");
          caption.replaceWith(line);
          line.append(caption, edit);
        }
        const facts = tag("ul", undefined, "ask-field-facts");
        const d = row.draft;
        for (const value of [
          d.measurements?.temperatureC !== undefined ? d.measurements.temperatureC + " °C air" : "",
          d.measurements?.apparentTemperatureC !== undefined ? "Feels like " + d.measurements.apparentTemperatureC + " °C · reported" : "",
          d.comfort === "just-right" ? "Just right" : d.comfort,
          row.clothing ? d.activity : undefined,
          d.layersKeptOn ? "Kept " + d.layersKeptOn : "",
          d.layersTakenOff ? "Removed " + d.layersTakenOff : "",
          d.layersAdded ? "Added " + d.layersAdded : "",
        ])
          if (value) facts.append(tag("li", value));
        if (facts.childElementCount) copy.append(facts);
        panel.append(garmentSketch(row.clothing), copy);
        return panel;
      }),
    );
  }
  draw();
  const feedback = tag("p", undefined, "ask-field-feedback");
  feedback.setAttribute("role", "status");
  if (!validTime)
    feedback.textContent = allowTime
      ? "What time was this? Say, for example, “at 5 PM.”"
      : "Give the observation again with a date in the past. Nothing was saved.";
  const footer = tag("div", undefined, "ask-field-footer");
  const saveButton = act(
    rows.length === 1
      ? rows[0].clothing
        ? "Save outfit"
        : "Save observation"
      : rows.length === 2
        ? "Save both outfits"
        : "Save " + rows.length + " outfits",
    () => void save(),
  );
  const help = tag("span", review ? "Say “save” or “cancel”." : "Not yet saved.");
  footer.append(help, saveButton);
  footer.hidden = !validTime;
  sheet.append(footer, feedback);
  body.append(sheet);
  function result(ok, message) {
    return { ok, message };
  }
  async function save() {
    if (!validTime) return result(false, "I need the time before I can save it.");
    if (state !== "draft")
      return result(false, state === "saved" ? "Already saved." : state === "saving" ? "Still saving." : "This draft was discarded.");
    state = "saving";
    saveButton.disabled = true;
    feedback.textContent = "Saving…";
    draw();
    try {
      await write(rows);
      state = "saved";
      draw();
      footer.hidden = true;
      const message = rows.length === 1 ? "Saved to the weather log." : "Saved " + rows.length + " outfits to separate weather logs.";
      feedback.textContent = message;
      review?.(null);
      return result(true, message);
    } catch (error) {
      state = "draft";
      draw();
      saveButton.disabled = false;
      const message = error instanceof Error ? error.message : "Couldn’t save. The draft is still here.";
      feedback.textContent = message;
      return result(false, message);
    }
  }
  async function cancel() {
    if (state !== "draft") return result(false, state === "saving" ? "Already saving." : "There’s no open draft to discard.");
    state = "discarded";
    footer.hidden = true;
    list.hidden = true;
    meta.hidden = true;
    const message = "Draft discarded. Nothing was saved.";
    feedback.textContent = message;
    review?.(null);
    return result(true, message);
  }
  async function correct({ person, clothing } = {}) {
    if (state !== "draft") return result(false, "There’s no open draft to edit.");
    const name = typeof person === "string" ? person.trim().toLocaleLowerCase() : "";
    const matches = name
      ? rows.filter(
          (row) =>
            row.name.toLocaleLowerCase() === name ||
            (["i", "me", "my", "you", "self"].includes(name) && (row.name === "You" || row.profileId === activeProfile())),
        )
      : rows.length === 1
        ? rows
        : [];
    if (matches.length !== 1) return result(false, "Say the name of the person whose outfit you want to change.");
    if (typeof clothing !== "string" || !clothing.trim() || clothing.length > 300) return result(false, "Say what they wore.");
    const row = matches[0];
    row.clothing = clothing.trim();
    draw();
    const message = (row.name === "You" ? "Your outfit" : row.name + "’s outfit") + " is now " + row.clothing + ". Say save when ready.";
    feedback.textContent = message;
    return result(true, message);
  }
  function spokenSummary() {
    return (
      rows
        .map(({ name, clothing, draft }) => {
          const subject = name === "You" || name === "Me" ? "You" : name;
          const event = clothing
            ? "wore " + clothing
            : draft.activity
              ? (subject === "You" ? "were " : "was ") + draft.activity
              : draft.measurements?.temperatureC !== undefined
                ? "reported " + draft.measurements.temperatureC + " degrees Celsius"
                : draft.notes?.trim().slice(0, 200)
                  ? "reported: " + draft.notes.trim().slice(0, 200)
                  : "has an observation";
          const comfort = draft.comfort ? ", and felt " + (draft.comfort === "just-right" ? "just right" : draft.comfort) : "";
          return subject + " " + event + comfort;
        })
        .join(". ") + (validTime ? ". Say save, cancel, or tell me what to correct." : ". What time was this?")
    );
  }
  async function setTime(time) {
    if (state !== "draft" || !allowTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      return result(false, "I need a past date and a time for this observation.");
    context.localTime = instant[0] + "T" + time;
    if (dateLabelNode) {
      dateLabelNode.dateTime = context.localTime;
      dateLabelNode.textContent = dayLabel + " · " + time;
    }
    validTime = true;
    footer.hidden = false;
    draw();
    feedback.textContent = "Updated to " + time + ".";
    return result(true, "The time is now " + time + ". Say save when ready.");
  }
  if (validTime || allowTime)
    review?.({
      get summary() {
        return spokenSummary();
      },
      save,
      cancel,
      correct,
      setTime,
    });
}
