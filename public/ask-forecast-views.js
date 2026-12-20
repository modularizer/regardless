/** Information-first forecast views. Missing forecasts and observations never become zero. */
import { personalTheme } from "./appearance.js";
import { downloadVisual } from "./visual-export-controls.js";

const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const f = (value) => (Number.isFinite(value) ? Math.round((value * 9) / 5 + 32) + "°" : "—");
const signed = (value) => (Number.isFinite(value) ? (value > 0 ? "+" : "") + Math.round(value * 18) / 10 + "°F" : "—");
const dateLabel = (value, zone) =>
  value
    ? new Intl.DateTimeFormat(undefined, { timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(
        new Date(value),
      )
    : "";
const weekday = (value) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(
    new Date(value + "T12:00:00Z"),
  );
function block(title, cls) {
  const section = node("section", undefined, "forecast-view " + (cls ?? ""));
  section.append(node("h3", title));
  return section;
}
function rule(summary, data, chosen, onPick) {
  const group = node("div", undefined, "forecast-sources");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", summary);
  for (const source of data) {
    const b = node("button", source.label, "forecast-pill");
    b.type = "button";
    b.setAttribute("aria-pressed", String(source.id === chosen));
    b.addEventListener("click", () => onPick(source, b));
    group.append(b);
  }
  return group;
}
function risePlot(title, unit, rows, observed = null) {
  const section = block(title, "forecast-vintages");
  const finite = rows.map((row) => row.value).filter(Number.isFinite);
  if (Number.isFinite(observed)) finite.push(observed);
  const low = finite.length ? Math.min(...finite) : 0,
    high = finite.length ? Math.max(...finite) : 0,
    span = high - low || 1;
  if (!rows.length) {
    section.append(node("p", "No comparable archived forecasts for this target.", "muted"));
    return section;
  }
  const header = node(
    "p",
    Number.isFinite(observed) ? "Observed for comparison: " + f(observed) + "F" : "No matching observed reading",
    "forecast-observed",
  );
  if (unit === "forecast") header.textContent = "Forecast daily high · earlier to latest";
  if (unit === "sources") header.textContent = rows.some((row) => row.saved) ? "Daily highs · saved forecasts marked" : "Daily highs · same local date";
  section.append(header);
  const list = node("ol", undefined, "forecast-dot-list");
  for (const row of rows) {
    const line = node("li");
    const label = node("span", row.label, "forecast-vintage-label");
    if (row.provider && row.provider !== row.label) label.append(node("small", row.provider, "forecast-provider"));
    if (row.saved) label.append(node("small", row.when, "forecast-provider"));
    if (row.when) label.title = row.when;
    const track = node("span", undefined, "forecast-track");
    track.setAttribute("aria-hidden", "true");
    if (Number.isFinite(observed)) {
      const mark = node("i", undefined, "forecast-actual-tick");
      mark.style.setProperty("--fraction", String(high === low ? 0.5 : (observed - low) / span));
      track.append(mark);
    }
    if (Number.isFinite(row.value)) {
      const dot = node("i", undefined, "forecast-vintage-dot");
      dot.style.setProperty("--fraction", String(high === low ? 0.5 : (row.value - low) / span));
      track.append(dot);
    }
    line.append(label, track, node("strong", Number.isFinite(row.value) ? f(row.value) + "F" : "Not saved"));
    list.append(line);
  }
  section.append(list);
  return section;
}
function withSources(host, list, onDraw) {
  if (!list.length) {
    host.append(node("p", "No forecast history has been saved for these dates yet.", "forecast-empty"));
    return;
  }
  const buttons = node("div"),
    canvas = node("div");
  let selected = list[0];
  function draw() {
    buttons.replaceChildren(
      rule("Forecast source", list, selected.id, (source, old) => {
        const buttonsBefore = Array.from(old.parentNode.children);
        selected = source;
        draw();
        buttons.querySelectorAll("button")[buttonsBefore.indexOf(old)]?.focus();
      }),
    );
    canvas.replaceChildren();
    onDraw(canvas, selected);
  }
  host.append(buttons, canvas);
  draw();
}
/** An Ask chart can be downloaded without serializing the page or issuing a request. */
function forecastExport(chart, component, signal) {
  if (document.documentElement.dataset.runtime !== "browser" || !component?.forecasts?.some(row => Number.isFinite(row.value))) return chart;
  const button = node("button", undefined, "forecast-export");
  button.type = "button";
  button.setAttribute("aria-label", "Download forecast chart as PNG");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", "M12 3v11m-4-4 4 4 4-4M5 16v4h14v-4");
  icon.append(path);
  button.append(icon);
  const status = node("p", undefined, "muted forecast-export-status");
  status.setAttribute("role", "status");
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const [engine, theme] = await Promise.all([import("./local-visual-media.js"), personalTheme()]);
      const degrees = value => Number.isFinite(value) ? Math.round(value * 9 / 5 + 32) : null;
      const visual = { ...component, unit: "°F",
        forecasts: component.forecasts.map(row => ({ ...row, value: degrees(row.value) })),
        observed: degrees(component.observed),
      };
      const image = await engine.exportBrowserVisual({ format: "png", width: 640, component: visual }, theme, signal);
      if (!signal?.aborted && chart.isConnected) downloadVisual(image, "png", "regardless-forecast");
    } catch (error) {
      if (!signal?.aborted) status.textContent = error.message;
    } finally { button.disabled = false; }
  });
  chart.classList.add("forecast-exportable");
  chart.append(button, status);
  return chart;
}

function caveats(host, notices) {
  if (notices?.length) host.append(node("p", notices.join(" "), "forecast-caveats"));
}
export async function showForecastView(mode, options) {
  const { location, signal, fetchData, startAnswer, body, review, text = "", date, clock } = options;
  const apparent = options.apparent ?? /\b(?:feels?[- ]like|does it feel like|apparent|apparent temperature)\b/i.test(text);
  const metric = apparent ? "Feels-like temperature" : "Air temperature";
  function metricSwitch() {
    const nav = node("div", undefined, "forecast-sources");
    nav.setAttribute("role", "group");
    nav.setAttribute("aria-label", "Temperature type");
    for (const [label, next] of [
      ["Air temp", false],
      ["Feels like", true],
    ]) {
      const b = node("button", label, "forecast-pill");
      b.type = "button";
      b.setAttribute("aria-pressed", String(next === apparent));
      b.addEventListener("click", () => {
        if (next === apparent) return;
        b.disabled = true;
        void showForecastView(mode, {
          ...options,
          apparent: next,
          startAnswer: (...args) => {
            if (nav.isConnected) (options.replaceAnswer ?? startAnswer)(...args);
          },
          active: () => nav.isConnected,
        })
          .catch((error) => {
            if (nav.isConnected) nav.append(node("small", error.message));
          })
          .finally(() => (b.disabled = false));
      });
      nav.append(b);
    }
    body.append(nav);
  }
  const params = new URLSearchParams({ latitude: location.latitude, longitude: location.longitude, timezone: location.timezone });
  if (apparent) params.set("metric", mode === "forecast-now" ? "apparent_temperature" : "apparentTemperature");
  const browserOnly = document.documentElement.dataset.runtime === "browser";
  const watchProvider = browserOnly ? "Open-Meteo · GFS" : "Weather.gov";
  if (mode === "forecast-watch") {
    const degree =
      /\b(?:by|at least)\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)\s*(?:degrees?\s*|°\s*)?(fahrenheit|celsius|[fc])\b/i.exec(
        text,
      );
    if (!clock || !degree) {
      startAnswer(
        "FORECAST WATCH",
        "Choose the hour and change",
        "Try: Notify me if tomorrow’s 3 PM forecast changes by 5 degrees Fahrenheit.",
      );
      return;
    }
    const words = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
      fifteen: 15,
      twenty: 20,
      thirty: 30,
    };
    const threshold = words[degree[1].toLowerCase()] ?? Number(degree[1]),
      unit = degree[2].toLowerCase().startsWith("f") ? "F" : "C";
    const thresholdC = unit === "F" ? (threshold * 5) / 9 : threshold;
    if (!Number.isFinite(thresholdC) || thresholdC < 1 || thresholdC > 20) {
      startAnswer(
        "FORECAST WATCH",
        "Set a change threshold",
        "Choose a change between 1.8 and 36 degrees Fahrenheit, or 1 and 20 degrees Celsius.",
      );
      return;
    }
    const label = weekday(date) + " · " + clock;
    const textLine =
      "Watch " + watchProvider + " for " + location.name + " on " + label + ". Flag a shift of at least " + threshold + " °" + unit + ".";
    startAnswer("FORECAST WATCH · DRAFT", "Watch for a change?", textLine);
    const panel = block("In-app notifications", "forecast-watch-note");
    panel.append(
      node(
        "p",
        browserOnly
          ? "Checks use new forecasts you save while using Regardless. You can also check from the inbox. No closed-tab alerts."
          : "Only newly archived Weather.gov forecasts count. The collector and watch worker must be running. This does not enable push, SMS, or email.",
      ),
    );
    let state = "draft";
    const b = node("button", "Enable watch", "forecast-pill");
    b.type = "button";
    const feedback = node("p", undefined, "muted");
    feedback.setAttribute("role", "status");
    const save = async () => {
      if (state !== "draft") return { ok: false, message: "This draft isn’t open." };
      state = "working";
      b.disabled = true;
      try {
        await fetchData("createForecastChangeWatch", undefined, {
          latitude: location.latitude,
          longitude: location.longitude,
          timezone: location.timezone,
          localTime: date + "T" + clock,
          thresholdC,
        });
        state = "saved";
        b.hidden = true;
        review?.(null);
        feedback.textContent = "Watch saved. Matches appear in Forecast notices.";
        return { ok: true, message: feedback.textContent };
      } catch (error) {
        state = "draft";
        b.disabled = false;
        feedback.textContent = error.message;
        return { ok: false, message: error.message };
      }
    };
    const cancel = async () => {
      state = "discarded";
      b.hidden = true;
      review?.(null);
      feedback.textContent = "Watch discarded.";
      return { ok: true, message: feedback.textContent };
    };
    b.addEventListener("click", () => void save());
    panel.append(b, feedback);
    body.append(panel);
    review?.({
      summary: textLine + " Say save to enable it, or cancel.",
      save,
      cancel,
      correct: async () => ({ ok: false, message: "Cancel and say the new time or threshold." }),
    });
    return;
  }
  if (mode === "forecast-now") {
    const answer = await fetchData("currentForecastHistory?" + params, signal);
    if (signal.aborted || (options.active && !options.active())) return;
    const current = answer.current,
      details = answer.targetLabel || "Current local hour";
    const lead = current
      ? "Latest " + metric.toLowerCase() + ": " + f(current.temperature) + "F, " + current.source + ". "
      : "No verified " + metric.toLowerCase() + " reading nearby. ";
    startAnswer("FORECAST HISTORY", "What’s happening now?", lead + details + " · " + location.name);
    metricSwitch();
    const currentCard = block("Latest observed", "forecast-current");
    currentCard.append(
      node("strong", current ? f(current.temperature) + "F" : "—", "forecast-current-temp"),
      node(
        "p",
        current
          ? current.source +
              " · " +
              (current.provenance === "reported" ? "Reported · " : "") +
              dateLabel(current.observedAt, location.timezone)
          : "No recent verified temperature available.",
        "muted",
      ),
    );
    body.append(currentCard);
    withSources(body, answer.sources, (slot, source) => {
      const rows = source.vintages.map((entry) => ({
        ...entry,
        when:
          "Retrieved " +
          dateLabel(entry.retrievedAt, location.timezone) +
          (entry.issuedAt ? "; issued " + dateLabel(entry.issuedAt, location.timezone) : "; issue time not reported"),
      }));
      slot.append(forecastExport(risePlot("Earlier forecasts for this hour", null, rows, source.component.observed), source.component, signal));
    });
    caveats(body, answer.notices);
    return;
  }
  if (mode === "forecast-week" || mode === "forecast-sources") {
    const answer = await fetchData("weeklyForecastEvolution?" + params, signal);
    if (signal.aborted || (options.active && !options.active())) return;
    const title = mode === "forecast-sources" ? "Where forecasts disagree" : "The next seven days";
    startAnswer(
      mode === "forecast-sources" ? "SOURCE COMPARISON" : "FORECAST HISTORY",
      title,
      location.name + " · " + (answer.dailyHighLabel ?? "Daily high"),
    );
    metricSwitch();
    let selected = answer.days.some((day) => day.date === date) ? date : answer.days[0]?.date;
    if (mode === "forecast-sources") {
      const nav = node("div", undefined, "forecast-week-grid"),
        content = node("div");
      nav.setAttribute("role", "group");
      nav.setAttribute("aria-label", "Choose a forecast day");
      for (const day of answer.days) {
        const b = node("button", weekday(day.date).split(",")[0], "forecast-day");
        b.type = "button";
        b.dataset.date = day.date;
        b.setAttribute("aria-label", weekday(day.date));
        b.addEventListener("click", () => {
          selected = day.date;
          drawSources();
        });
        nav.append(b);
      }
      function drawSources() {
        const rows = answer.sources
          .map((source) => {
            const high = (vintage) => vintage?.days.find((item) => item.date === selected)?.high ?? null;
            const saved = source.current ? null : source.history.findLast((vintage) => Number.isFinite(high(vintage)));
            return {
              label: source.label,
              provider: source.provider,
              value: high(source.current ?? saved),
              isLive: Boolean(source.current),
              saved: Boolean(saved),
              when: source.current
                ? "Retrieved " + dateLabel(source.current.retrievedAt, location.timezone)
                : saved ? "Saved " + dateLabel(saved.retrievedAt, location.timezone) : "No usable forecast",
            };
          })
          .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
        const numbers = rows.filter((row) => row.isLive).map((row) => row.value).filter(Number.isFinite);
        content.replaceChildren(risePlot(weekday(selected), "sources", rows));
        if (numbers.length > 1)
          content.prepend(
            node(
              "p",
              "Spread: " + f(Math.min(...numbers)) + " to " + f(Math.max(...numbers)) + "F across " + numbers.length + " sources.",
              "forecast-spread",
            ),
          );
        for (const b of nav.children) b.setAttribute("aria-pressed", String(b.dataset.date === selected));
      }
      body.append(nav, content);
      drawSources();
      caveats(body, answer.notices);
      return;
    }
    withSources(body, answer.sources, (slot, source) => {
      const nav = node("div", undefined, "forecast-week-grid");
      nav.setAttribute("role", "group");
      nav.setAttribute("aria-label", "Choose a forecast day");
      const chart = node("div");
      function showDay() {
        const day = answer.days.find((item) => item.date === selected);
        const rows = source.history.map((vintage) => ({
          label: dateLabel(vintage.issuedAt ?? vintage.retrievedAt, location.timezone),
          when: vintage.issuedAt ? "Provider issue time" : "Archive retrieval time",
          value: vintage.days.find((item) => item.date === selected)?.high ?? null,
        }));
        const latest = source.current?.days.find((item) => item.date === selected)?.high ?? null;
        if (source.current) rows.push({ label: "Latest forecast", value: latest });
        chart.replaceChildren(forecastExport(risePlot(weekday(selected), "forecast", rows), source.comparisonByDay?.[selected], signal));
        const coverage = source.current?.days.find((item) => item.date === selected);
        if (coverage && !Number.isFinite(latest))
          chart.append(
            node(
              "p",
              "Daily high withheld: " + coverage.availableHours + " of " + coverage.expectedHours + " hourly readings available.",
              "forecast-caveats",
            ),
          );
        if (!day) return;
        for (const item of nav.children) item.setAttribute("aria-pressed", String(item.dataset.date === selected));
      }
      for (const day of answer.days) {
        const b = node("button", undefined, "forecast-day");
        b.type = "button";
        b.dataset.date = day.date;
        const latest = source.current?.days.find((item) => item.date === day.date)?.high ?? null;
        b.setAttribute(
          "aria-label",
          weekday(day.date) + ", " + (Number.isFinite(latest) ? f(latest) + " Fahrenheit" : "high not available"),
        );
        b.append(node("span", weekday(day.date).split(",")[0]), node("strong", f(latest)));
        b.addEventListener("click", () => {
          selected = day.date;
          showDay();
        });
        nav.append(b);
      }
      slot.append(nav, chart);
      showDay();
    });
    caveats(body, answer.notices);
    return;
  }
  if (mode === "forecast-notices") {
    const [answer, settings] = await Promise.all([fetchData("forecastChangeNotices", signal), fetchData("forecastChangeWatches", signal)]);
    if (signal.aborted || (options.active && !options.active())) return;
    startAnswer("FORECAST WATCHES", "Forecast change inbox", "Compare new and previous forecasts for the same place and hour.");
    const entries = answer.notices ?? answer;
    if (!entries.length) body.append(node("p", "No forecast changes have crossed your watch thresholds yet.", "forecast-empty"));
    for (const entry of entries) {
      const item = block("Forecast changed", "forecast-notice");
      item.append(
        node("strong", signed(entry.changeC), "forecast-current-temp"),
        node("p", (entry.source || watchProvider) + " · " + dateLabel(entry.targetAt, entry.timezone ?? location.timezone), "muted"),
      );
      if (Number.isFinite(entry.previous?.value) && Number.isFinite(entry.current?.value))
        item.append(node("p", f(entry.previous.value) + " → " + f(entry.current.value) + "F", "muted"));
      body.append(item);
    }
    for (const watch of settings.watches ?? []) {
      if (watch.stoppedAt || Date.parse(watch.targetAt) <= Date.now()) continue;
      const item = block(dateLabel(watch.targetAt, watch.timezone ?? location.timezone), "forecast-watch-note");
      item.append(node("p", (watch.source || watchProvider) + " · " + signed(watch.thresholdC).replace(/^\+/, "") + " or more" + (watch.baselineReady ? "" : " · awaiting first forecast"), "muted"));
      const b = node("button", "Stop watch", "forecast-pill");
      b.type = "button";
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          await fetchData("stopForecastChangeWatch", undefined, { id: watch.id });
          item.remove();
        } catch (error) {
          item.append(node("p", error.message));
          b.disabled = false;
        }
      });
      item.append(b);
      if (browserOnly) {
        const check = node("button", "Check now", "forecast-pill");
        const feedback = node("p", undefined, "muted");
        feedback.setAttribute("role", "status");
        check.type = "button";
        check.addEventListener("click", async () => {
          check.disabled = true;
          try {
            const update = await fetchData("checkForecastChangeWatch", signal, { id: watch.id });
            if (!item.isConnected) return;
            if (!update.refreshed) {
              feedback.textContent = "Couldn’t refresh Open-Meteo. Saved forecasts and notices are still available.";
              return;
            }
            await showForecastView(mode, { ...options, startAnswer: options.replaceAnswer ?? startAnswer });
          } catch (error) {
            if (item.isConnected) feedback.textContent = error.message;
          } finally { check.disabled = false; }
        });
        item.append(check, feedback);
      }
      body.append(item);
    }
    caveats(body, [browserOnly
      ? "Matches are saved on this device as you use the weekly forecast view or check a watch. No background checks or push alerts."
      : "Matches appear here after the archive collector and watch worker run. No push notifications are configured."]);
  }
}
