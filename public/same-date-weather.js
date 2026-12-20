/** Mountable comparison. Consumers decide where and when to display it. */
import { displayWeatherTemperature } from "./weather-units.js";

export const fahrenheit = (celsius) => Number.isFinite(celsius) ? celsius * 1.8 + 32 : NaN;
export const temp = (value) => (Number.isFinite(value) ? Math.round(displayWeatherTemperature(value)) + "°" : "—");
const inches = (value) => (Number.isFinite(value) ? (value / 25.4).toFixed(2) + " in" : "—");
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
};
export const dateText = (date, options) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));

export function renderSameDateWeather(host, data) {
  const list = node("ul", null, "history-rows");
  const source = node("p", "Historical weather estimates, not forecasts issued at the time. ", "history-source");
  const link = node("a", "ERA5 via Open-Meteo");
  link.href = "https://open-meteo.com/en/docs/historical-weather-api";
  source.append(link);
  function add(label, weather, note) {
    const li = node("li"),
      title = node("div");
    title.append(node("strong", label));
    if (note) title.append(node("small", note, "history-count"));
    const high = temp(weather?.high),
      low = temp(weather?.low),
      wet = inches(weather?.precipitationMm);
    if (weather && [high, low, wet].some((value) => value !== "—")) {
      const value = node("span", null, "history-value");
      value.setAttribute("aria-label", "High " + high + ", low " + low + ", precipitation " + wet);
      value.append(node("span", high + " / " + low), node("small", wet));
      li.append(title, value);
    } else {
      li.append(title, node("small", "No data"));
    }
    list.append(li);
  }
  const { high, low, precipitationMm } = data.decade;
  const counts = new Set([high.count, low.count, precipitationMm.count]);
  const coverage =
    counts.size === 1
      ? high.count + " of 10 matching dates"
      : "Available years: high " + high.count + ", low " + low.count + ", precipitation " + precipitationMm.count;
  add("10-year average", { high: high.value, low: low.value, precipitationMm: precipitationMm.value }, coverage);
  for (const match of data.selected) {
    const label = match.yearsAgo === 1 ? "Last year" : match.yearsAgo + " years ago";
    add(label, match.weather, match.date ? match.date.slice(0, 4) : "No matching calendar date");
  }
  host.replaceChildren(list, source);
}
