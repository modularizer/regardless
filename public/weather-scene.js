/** Forecast table, illustrated recap and its playback. */
import { windFrom } from "./icon-style.js";
import { weatherIcon } from "./weather-icon.js";
import { averageError, render } from "./weather-render.js";
import { $, cell, fullTime, point, recapStyle, show, state } from "./weather-state.js";

export function renderTable(rows, at, changes) {
  const ref = rows.find((r) => r.kind === "reanalysis");
  const cols = ref && !changes ? ["Source", "Value", "Avg. error¹"] : ["Source", "Value"];
  const headers = document.createElement("tr");
  headers.append(
    ...cols.map((n) => {
      const th = cell("th", n);
      th.scope = "col";
      return th;
    }),
  );
  $("columns").replaceChildren(headers);
  $("caption").textContent =
    cols.length > 2 ? "Selected hour · ¹ average error vs. ERA5 over matched hours" : "Selected " + (changes ? "lead time" : "hour");
  $("values").replaceChildren(
    ...rows
      .filter((s) => !state.hidden.has(s.id))
      .map((row) => {
        const tr = document.createElement("tr");
        const value = row.points.find((p) => (row.kind === "station" && !changes ? Math.abs(p.x - at) < 1800000 : p.x === at));
        const label = cell("td", row.label);
        const graphic = weatherIcon(value?.weather, $("units").value, recapStyle);
        if (graphic) label.prepend(graphic);
        label.title = row.provider + " · Retrieved " + new Date(row.retrievedAt).toLocaleString();
        const measuredAt = changes && value?.time ? Date.parse(value.time) : value?.x;
        const displayed = value ? show(value.y) + (row.kind === "station" && value.y !== null ? " at " + fullTime(measuredAt) : "") : "—";
        if (value?.initializedAt) label.title += " · Run initialized " + value.initializedAt;
        const amount = cell("td", displayed);
        if (state.data.metric === "wind_speed_10m" && value?.weather) {
          const { windFromDegrees, gustKmh } = value.weather;
          const windDetails = [
            windFrom(windFromDegrees) ? "from " + windFrom(windFromDegrees) : "",
            Number.isFinite(gustKmh) ? "gusts " + show(gustKmh) : "",
          ].filter(Boolean);
          if (windDetails.length) {
            const detail = cell("small", windDetails.join(" · "));
            detail.className = "muted";
            amount.append(document.createElement("br"), detail);
          }
        }
        tr.append(label, amount);
        if (cols.length > 2) {
          const err = averageError(row, ref);
          tr.append(cell("td", err ? show(err[0], true) + " (" + err[1] + "h)" : "—"));
        }
        return tr;
      }),
  );
}

export function stopPlayback() {
  clearInterval(state.playback);
  state.playback = undefined;
  const button = $("weather-play");
  if (button) {
    button.setAttribute("aria-pressed", "false");
    button.textContent = $("view").value === "changes" ? "Play changes" : "Play day";
  }
}

export function renderScene(rows, at, changes) {
  const scene = $("weather-scene");
  scene.hidden = at === undefined;
  if (at === undefined) {
    stopPlayback();
    return;
  }
  const candidate = rows
    .flatMap((row) => {
      const item = row.points.find((item) => item.x === at && item.weather?.condition);
      return item ? [{ row, item }] : [];
    })
    .sort((a, b) => Number(b.row.id === "weather-gov") - Number(a.row.id === "weather-gov"))[0];
  const weather = candidate?.item.weather,
    condition = weather?.condition ?? "";
  scene.dataset.sky = !condition
    ? "plain"
    : weather?.daylight === "night"
      ? "night"
      : /snow|ice/.test(condition)
        ? "snow"
        : /rain|drizzle|thunder|sleet/.test(condition)
          ? "rain"
          : /cloud|fog|mist|smoke/.test(condition)
            ? "cloud"
            : "sun";
  scene.classList.toggle("scene-has-rain", /rain|drizzle|thunder|sleet/.test(condition));
  scene.classList.toggle("scene-has-snow", /snow|ice/.test(condition));
  $("scene-condition").textContent = condition ? condition.replaceAll("-", " ") : sceneTimeLabel(changes, at);
  $("scene-source").textContent = candidate ? candidate.row.label + " · " + sceneTimeLabel(changes, at) : "";
  const control = $("weather-play");
  control.disabled = Number(point.max) < 1;
  control.textContent = state.playback ? "Pause" : changes ? "Play changes" : "Play day";
}

function sceneTimeLabel(changes, at) {
  return changes ? (at === 0 ? "Result" : at + " days out") : fullTime(at);
}

export function bindPlayback() {
  $("weather-play").onclick = () => {
    if (state.playback) {
      stopPlayback();
      return;
    }
    if (!state.data || Number(point.max) < 1) return;
    if (Number(point.value) >= Number(point.max)) point.value = "0";
    state.playback = setInterval(() => {
      const index = Number(point.value);
      if (index >= Number(point.max)) {
        stopPlayback();
        return;
      }
      point.value = String(index + 1);
      render(false);
    }, 650);
    $("weather-play").setAttribute("aria-pressed", "true");
    render(false);
  };
}
