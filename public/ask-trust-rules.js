/** Human review of source trust. JSON is the advanced configuration contract, not a required form. */
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const aliases = {
  gfs: "gfs_seamless",
  "noaa gfs": "gfs_seamless",
  ecmwf: "ecmwf_ifs025",
  ifs: "ecmwf_ifs025",
  icon: "icon_seamless",
  "dwd icon": "icon_seamless",
  gem: "gem_seamless",
  jma: "jma_seamless",
  "uk met office": "ukmo_seamless",
  "weather.gov": "weather-gov",
  "weather gov": "weather-gov",
  nws: "weather-gov",
};
const seasons = { winter: "DJF", spring: "MAM", summer: "JJA", fall: "SON", autumn: "SON" };
export function trustIntent(question) {
  if (/^learn (?:forecast|source) (?:trust|weights)(?: from (?:history|observations))?[.!]?$/i.test(question.trim()))
    return { autoLearn: true };
  if (/^(?:stop learning forecast (?:trust|weights)|use manual forecast trust)[.!]?$/i.test(question.trim())) return { autoLearn: false };
  const json = /^configure forecast trust\s*:\s*(\[[\s\S]*\])\s*$/i.exec(question);
  if (json) {
    try {
      return { replace: JSON.parse(json[1]) };
    } catch {
      return { error: "That isn’t a valid JSON list of trust rules." };
    }
  }
  if (/^reset forecast trust(?:\s+rules)?[.!]?$/i.test(question.trim())) return { replace: [] };
  const simple = /^trust (.+?) (twice|three times|half) as much(?: (?:in|during) (winter|spring|summer|fall|autumn))?[.!]?$/i.exec(
    question.trim(),
  );
  if (simple) {
    const source = aliases[simple[1].toLowerCase().replace(/[-·]+/g, " ").replace(/\s+/g, " ")];
    if (!source) return { error: "Use a source name, like NOAA GFS, ECMWF, or Weather.gov." };
    const weight = { twice: 2, "three times": 3, half: 0.5 }[simple[2].toLowerCase()];
    return {
      prepend: { id: "voice-" + Date.now(), source, weight, ...(simple[3] ? { when: { season: seasons[simple[3].toLowerCase()] } } : {}) },
    };
  }
  return { error: "Try ‘Trust GFS twice as much in winter’, or give an ordered JSON recipe." };
}
function conditionLabel(when) {
  if (!when) return "All conditions";
  if (when.season) return { DJF: "Dec–Feb", MAM: "Mar–May", JJA: "Jun–Aug", SON: "Sep–Nov" }[when.season] ?? when.season;
  if (when.all || when.any) return (when.all ?? when.any).map(conditionLabel).join(when.all ? " and " : " or ");
  if (when.months) return "Months " + when.months.join(", ");
  if (when.metric) return when.metric === "temperature" ? "Air temperature" : "Feels-like temperature";
  if (when.leadDays) return "Lead days " + (when.leadDays.min ?? 0) + "–" + (when.leadDays.max ?? 6);
  if (when.consensusC)
    return (
      "Unweighted high " +
      [
        when.consensusC.min === undefined ? null : "≥" + when.consensusC.min + " °C",
        when.consensusC.max === undefined ? null : "≤" + when.consensusC.max + " °C",
      ]
        .filter(Boolean)
        .join(" and ")
    );
  return "See recipe";
}
export async function showTrustRules(mode, { text, signal, fetchData, startAnswer, body, review }) {
  const data = await fetchData("forecastTrustPolicy", signal);
  if (signal.aborted) return;
  const listing = (rules) => {
    const labels = Object.fromEntries(data.sources.map((x) => [x.id, x.label]));
    if (!rules.length) {
      body.append(el("p", "All available sources start with equal weight.", "muted"));
      return;
    }
    const list = el("ol", undefined, "forecast-trust-rules");
    for (const rule of rules) {
      const li = el("li");
      li.append(
        el("strong", (labels[rule.source] ?? rule.source) + " · " + (rule.weight === 0 ? "excluded" : rule.weight + "×")),
        el("small", conditionLabel(rule.when)),
      );
      list.append(li);
    }
    body.append(list, el("p", "The first matching rule for each source wins.", "muted"));
  };
  if (mode === "forecast-trust") {
    startAnswer("FORECAST BLEND", "Source trust rules", "Weights express preferences, not the chance a forecast is right.");
    listing(data.rules);
    body.append(
      el(
        "p",
        data.autoLearn
          ? data.rules.length
            ? "Learning is on standby while custom rules are active."
            : "Automatic weighting is enabled. It falls back to equal weights without enough evidence."
          : "Automatic weighting is off.",
        "muted",
      ),
    );
    const doc = el("a", "Trust policy and agent examples");
    doc.href = "https://github.com/modularizer/regardless/blob/main/docs/FORECAST_CONFIDENCE.md";
    body.append(doc);
    body.append(el("p", "Say ‘Trust GFS twice as much in winter’ to add a preference.", "muted"));
    return;
  }
  const intent = trustIntent(text);
  if (intent.error) {
    startAnswer("SOURCE TRUST", "Set a trust preference", intent.error);
    return;
  }
  const proposed = intent.prepend ? [intent.prepend, ...data.rules] : (intent.replace ?? data.rules);
  const validated = await fetchData("draftForecastTrustPolicy", signal, {
    revision: data.revision,
    rules: proposed,
    ...(intent.autoLearn === undefined ? {} : { autoLearn: intent.autoLearn }),
  });
  if (signal.aborted) return;
  const message =
    intent.autoLearn === true
      ? "Learn source weights from verified past days and only use them when they beat equal weights on newer days. Custom rules take precedence."
      : intent.autoLearn === false
        ? "Turn off automatically learned weights. Keep your custom rules."
        : intent.prepend
          ? "Put " +
            (data.sources.find((x) => x.id === intent.prepend.source)?.label ?? intent.prepend.source) +
            " first among its own rules at " +
            intent.prepend.weight +
            " times default weight for " +
            conditionLabel(intent.prepend.when) +
            "."
          : "Replace the current trust policy with " + validated.rules.length + " rules.";
  startAnswer("SOURCE TRUST · DRAFT", "Update forecast trust?", message);
  listing(validated.rules);
  const feedback = el("p", undefined, "muted");
  feedback.setAttribute("role", "status");
  const button = el("button", "Save trust rules");
  button.type = "button";
  let open = true;
  const save = async () => {
    if (!open || button.disabled) return { ok: false, message: "This draft isn’t open." };
    button.disabled = true;
    try {
      await fetchData("saveForecastTrustPolicy", undefined, validated);
      open = false;
      button.hidden = true;
      review?.(null);
      feedback.textContent = "Trust rules saved.";
      return { ok: true, message: feedback.textContent };
    } catch (error) {
      button.disabled = false;
      feedback.textContent = error.message;
      return { ok: false, message: error.message };
    }
  };
  const cancel = async () => {
    open = false;
    button.hidden = true;
    review?.(null);
    feedback.textContent = "Trust rules were not changed.";
    return { ok: true, message: feedback.textContent };
  };
  button.addEventListener("click", () => void save());
  body.append(button, feedback);
  review?.({
    summary: message + " Say save or cancel.",
    save,
    cancel,
    correct: async () => ({ ok: false, message: "Cancel and say the corrected preference." }),
  });
}
