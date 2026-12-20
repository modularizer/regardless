/** A range of model outputs and a calibrated prediction interval are different quantities. */
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const number = Number.isFinite;
const clamp = (v) => Math.max(0, Math.min(1, v));
const pct = (v) => Math.round(clamp(v) * 100) + "%";

const svgNode = (tag, attrs) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const prediction = (day) => {
  const c = day.confidence,
    i = c?.interval;
  return c?.status === "estimated" && number(i?.low) && number(i?.high) ? i : null;
};
const closeIcon = () => {
  const svg = svgNode("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  svg.append(svgNode("path", { d: "M6 6l12 12M18 6 6 18" }));
  return svg;
};

function mountVerificationImport(dialog, signal, fetchData) {
  const tools = el("section", undefined, "blend-quiet");
  const file = el("input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  const pick = el("button", "Choose verified highs…", "blend-open");
  pick.type = "button";
  const save = el("button", "Import", "blend-open");
  save.type = "button";
  save.hidden = true;
  const status = el("p");
  status.setAttribute("role", "status");
  let reviewed = null;
  let generation = 0;
  pick.addEventListener("click", () => { file.value = ""; file.click(); });
  file.addEventListener("change", async () => {
    const version = ++generation;
    reviewed = null;
    save.hidden = true;
    const selected = file.files?.[0];
    if (!selected) return;
    try {
      if (selected.size > 120_000) throw new Error("Choose a verification JSON file under 120 KB.");
      let data;
      try { data = JSON.parse(await selected.text()); } catch { throw new Error("Choose a valid verification JSON file."); }
      const review = await fetchData("reviewVerifiedDailyHighs", signal, data);
      if (version !== generation || signal?.aborted) return;
      const { latitude, longitude, timezone } = review.location;
      status.textContent = review.count + " measured days at " + latitude + ", " + longitude + " (" + timezone + "). Import only if these are verified readings, not forecasts or estimates.";
      reviewed = data;
      save.hidden = false;
    } catch (error) {
      if (version === generation && !signal?.aborted) status.textContent = error.message;
    }
  });
  save.addEventListener("click", async () => {
    if (!reviewed || save.disabled) return;
    save.disabled = pick.disabled = true;
    try {
      const result = await fetchData("importVerifiedDailyHighs", signal, reviewed);
      reviewed = null;
      save.hidden = true;
      status.textContent = result.inserted + " imported; " + result.alreadyRecorded + " already saved. Ask for forecast confidence again to include them.";
    } catch (error) { if (!signal?.aborted) status.textContent = error.message; }
    finally { save.disabled = pick.disabled = false; }
  });
  const help = el("a", "File format");
  help.href = "https://github.com/modularizer/regardless/blob/main/docs/FORECAST_DAILY_HIGH_CALIBRATION.md";
  help.target = "_blank";
  help.rel = "noopener";
  tools.append(pick, " ", help, file, save, status);
  dialog.append(tools);
}

export async function showForecastBlend({ location, signal, fetchData, startAnswer, body, text = "", active }) {
  const feels = /\b(?:apparent|feels?[ -]+like|wind[ -]+chill|heat index)\b/i.test(text);
  const metric = feels ? "apparentTemperature" : "temperature";
  const celsius = /\b(?:celsius|centigrade)\b|°\s*C\b/i.test(text);
  const temperature = (v, step = false, precise = true, unit = true) => {
    if (!number(v)) return "—";
    const value = celsius ? v : (v * 9) / 5 + (step ? 0 : 32);
    return (
      new Intl.NumberFormat(undefined, { maximumFractionDigits: precise ? 1 : 0 }).format(value) + "°" + (unit ? (celsius ? "C" : "F") : "")
    );
  };
  const params = new URLSearchParams({
    latitude: location.latitude,
    longitude: location.longitude,
    timezone: location.timezone || "UTC",
    metric,
  });
  const data = await fetchData("forecastBlend?" + params, signal);
  if (signal?.aborted || (active && !active())) return;
  const days = (Array.isArray(data.days) ? data.days : []).slice(0, 7);
  const panel = el("section", undefined, "blend-panel");
  const label = feels ? "Feels-like highs" : "Forecast highs";
  const first = days[0],
    interval = first && prediction(first);
  const summary = number(first?.blend?.mean)
    ? "Today’s weighted high for " +
      location.name +
      " is " +
      temperature(first.blend.mean) +
      ". " +
      (number(interval?.low) && number(interval?.high)
        ? "The estimated range is " + temperature(interval.low) + " to " + temperature(interval.high) + "."
        : "There isn’t enough comparable verified history for an accuracy estimate.")
    : "There’s no comparable daily high for " + location.name + ".";
  startAnswer("", label, "", summary);
  body.append(panel);
  if (!days.length) {
    panel.append(el("p", "No comparable forecasts are available for this location yet.", "blend-quiet"));
    return;
  }

  const hero = el("div", undefined, "blend-hero");
  const headline = el("div", undefined, "blend-headline");
  const graphic = svgNode("svg", { class: "blend-graph", viewBox: "0 0 280 72", preserveAspectRatio: "none", "aria-hidden": "true" });
  const nav = el("div", undefined, "blend-dates");
  nav.setAttribute("role", "group");
  nav.setAttribute("aria-label", "Forecast date");
  const open = el("button", "Sources & accuracy", "blend-open");
  open.type = "button";
  open.setAttribute("aria-haspopup", "dialog");
  open.setAttribute("aria-label", "Sources & accuracy");
  const chevron = svgNode("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" });
  chevron.append(svgNode("path", { d: "m6 3.5 4.5 4.5L6 12.5" }));
  open.append(chevron);
  const dialog = el("dialog", undefined, "blend-evidence");
  const top = el("header", undefined, "blend-evidence-head");
  const heading = el("h2", "Sources & accuracy");
  heading.id = "blend-evidence-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  const close = el("button", undefined, "blend-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close sources and accuracy");
  close.append(closeIcon());
  top.append(heading, close);
  const detail = el("div", undefined, "blend-details");
  dialog.append(top, detail);
  if (document.documentElement.dataset.runtime === "browser") mountVerificationImport(dialog, signal, fetchData);
  open.addEventListener("click", () => dialog.showModal());
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) dialog.close();
  });
  headline.setAttribute("aria-live", "polite");
  hero.append(headline, graphic, nav);
  panel.append(hero, open, dialog);
  const values = days.flatMap((day) => [day.blend?.mean, prediction(day)?.low, prediction(day)?.high]).filter(number);
  const lower = Math.min(...values),
    upper = Math.max(...values);
  const x = (i) => ((i + 0.5) * 280) / days.length;
  const y = (v) => 36 - ((v - (upper + lower) / 2) / Math.max(4, upper - lower)) * 50;
  function plot(selected) {
    graphic.replaceChildren();
    if (!values.length) return;
    for (const level of [11, 36, 61]) graphic.append(svgNode("path", { class: "blend-gridline", d: `M0 ${level}H280` }));
    graphic.append(svgNode("path", { class: "blend-guide", d: `M${x(selected)} 0V72` }));
    for (const [i, day] of days.entries()) {
      const range = prediction(day);
      if (range)
        graphic.append(
          svgNode("path", {
            class: i === selected ? "blend-band is-selected" : "blend-band",
            d: `M${x(i)} ${y(range.low)}V${y(range.high)}`,
          }),
        );
    }
    let path = "",
      connected = false;
    for (const [i, day] of days.entries()) {
      const mean = day.blend?.mean;
      if (!number(mean)) {
        connected = false;
        continue;
      }
      path += (connected ? "L" : "M") + x(i) + " " + y(mean) + " ";
      connected = true;
    }
    if (path) graphic.append(svgNode("path", { class: "blend-line", d: path }));
    for (const [i, day] of days.entries()) {
      const mean = day.blend?.mean;
      if (number(mean))
        graphic.append(
          svgNode("circle", {
            class: i === selected ? "blend-point is-selected" : "blend-point",
            cx: x(i),
            cy: y(mean),
            r: i === selected ? 4.25 : 2.5,
          }),
        );
    }
  }
  function draw(day, index) {
    for (const [i, b] of Array.from(nav.children).entries()) b.setAttribute("aria-pressed", String(index === i));
    const blend = day.blend || {},
      sources = blend.sources || [],
      confidence = day.confidence,
      spread = blend.disagreement;
    const range = prediction(day);
    const when = el("p", day.label || day.date, "blend-when");
    const value = el("strong", temperature(blend.mean, false, false), "blend-value");
    if (!number(blend.mean)) value.setAttribute("aria-label", "No forecast");
    const rangeBox = el("div", undefined, "blend-range");
    if (range) {
      rangeBox.append(
        el("strong", temperature(range.low, false, true, false) + "–" + temperature(range.high)),
        el("span", number(range.coverage) ? pct(range.coverage) + " estimated range" : "Estimated range"),
      );
    } else if (number(blend.mean)) rangeBox.append(el("span", "No accuracy estimate yet"));
    const current = el("div", undefined, "blend-current");
    current.append(when, value);
    headline.replaceChildren(current, rangeBox);
    plot(index);
    const metrics = el("dl", undefined, "blend-metrics");
    const stat = (term, val) => {
      const cell = el("div");
      cell.append(el("dt", term), el("dd", val));
      metrics.append(cell);
    };
    stat(label, temperature(blend.mean));
    stat("Source spread", number(spread?.min) && number(spread?.max) ? temperature(spread.min) + "–" + temperature(spread.max) : "—");
    detail.replaceChildren(el("p", day.label || day.date, "blend-quiet"), metrics);
    if (range) {
      if (number(confidence.sampleCount)) stat("Matched days", String(confidence.sampleCount));
      if (number(confidence.heldOutCoverage) && confidence.heldOutDays > 0)
        stat("Validation coverage", pct(confidence.heldOutCoverage) + " of " + confidence.heldOutDays + " days");
    } else if (confidence?.reason) detail.append(el("p", confidence.reason, "blend-quiet"));
    if (number(confidence?.withinToleranceProbability) && number(confidence.toleranceC))
      stat("Within ±" + temperature(confidence.toleranceC, true), pct(confidence.withinToleranceProbability));
    if (day.learning) {
      const note = day.learning.applied
        ? "Learned weights: newer validation days averaged " +
          temperature(day.learning.candidateMaeC, true) +
          " error, versus " +
          temperature(day.learning.baselineMaeC, true) +
          " with equal weights."
        : day.learning.reason === "no-validated-improvement"
          ? "Using equal weights: the candidate did not beat them on newer verified days."
          : "Using equal weights until enough comparable observed days are available.";
      detail.append(el("p", note, "blend-quiet"));
    }
    if (Array.isArray(data.notices))
      for (const notice of data.notices.filter((n) => typeof n === "string").slice(0, 3)) detail.append(el("p", notice, "blend-quiet"));
    if (!sources.length) return;
    const heading = el("h3", "What went into it", "blend-source-heading");
    const list = el("ul", undefined, "blend-sources");
    const errors = new Map((confidence?.perSource || []).map((item) => [item.id, item]));
    for (const source of sources) {
      const row = el("li"),
        identity = el("div"),
        reading = el("div", undefined, "blend-source-value");
      identity.append(el("strong", data.sourceLabels?.[source.id] || source.label || source.id || "Source"));
      const condition = typeof source.condition === "string" ? source.condition : source.condition?.label || source.condition?.summary;
      const ruleName = source.ruleLabel || condition;
      if (ruleName) identity.append(el("small", ruleName));
      const past = errors.get(source.id);
      if (number(past?.maeC) && number(past?.days) && past.days > 0)
        identity.append(el("small", "Average miss " + temperature(past.maeC, true) + " · " + past.days + " matched days"));
      reading.append(el("strong", temperature(source.value)));
      if (number(source.share)) reading.append(el("small", pct(source.share) + " weight"));
      else if (number(source.weight)) reading.append(el("small", source.weight + "× weight"));
      row.append(identity, reading);
      if (number(source.share)) {
        const bar = el("span", undefined, "blend-weight");
        bar.style.setProperty("--share", pct(source.share));
        bar.setAttribute("aria-hidden", "true");
        row.append(bar);
      }
      list.append(row);
    }
    detail.append(heading, list);
  }
  for (const [i, day] of days.entries()) {
    const date = new Date(day.date + "T12:00:00Z");
    const short = Number.isNaN(date.getTime())
      ? day.label || "—"
      : new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short" }).format(date);
    const b = el("button", undefined, "blend-date");
    b.type = "button";
    b.setAttribute(
      "aria-label",
      (day.label || day.date || short) + ": " + (number(day.blend?.mean) ? temperature(day.blend.mean, false, false) : "no forecast"),
    );
    b.append(el("span", i === 0 ? "Today" : short), el("strong", temperature(day.blend?.mean, false, false, false)));
    b.addEventListener("click", () => draw(day, i));
    nav.append(b);
  }
  draw(days[0], 0);
}
