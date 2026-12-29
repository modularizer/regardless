/** Actual phone-width Chromium entry-point check. Run with electron --ozone-platform=headless scripts/qa-forecast-zoom.mjs. */
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";

const publicRoot = new URL("../public/", import.meta.url);
const home = (await readFile(new URL("home.html", publicRoot), "utf8"))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
  .replace("</body>", '<script type="module" src="/zoom-fixture.js"></script></body>');

const fixture = `
import { mountHomeDayCarousel } from "/home-day-carousel.js";
import { mountHomeForecastHistory } from "/home-forecast-history.js";
import { fitHomeWeatherCard } from "/home-card-fit.js";
import { inlineTodayWeatherChart } from "/home-weather-preview.js";

const today = "2026-12-20";
const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const sample = (date, lead = 0) => ({
  date, condition: ["snow", "rain", "clear"][lead % 3],
  high: 3 + lead, low: -4 + lead, rainMm: lead % 3 === 1 ? 5 : 0,
  snowfallCm: lead % 3 === 0 ? 4 : 0, windKmh: 18, gustKmh: 29, forecastLead: lead,
});
const history = mountHomeForecastHistory({
  async load(end) {
    const dates = Array.from({length: 8}, (_, i) => shift(end, i - 7));
    return { dates, forecasts: Array.from({length: 10}, (_, i) => ({
      lead: i + 1, days: dates.map(date => sample(date, i + 1)),
    })) };
  },
  timezone: () => "America/Los_Angeles",
  selectDate: date => carousel.selectFromHistory(date),
  onZoomChange: () => carousel.resizeForZoom(),
});
const carousel = mountHomeDayCarousel({
  async read(end, count) {
    return { days: Array.from({length: count}, (_, i) => ({
      ...sample(shift(end, i-count+1)), kind: "station", source: "Fixture station",
    })) };
  },
  showHistory(geometry) {
    history.show("fixture", { ...geometry, current: { date: today, temperature: 4, condition: "clear" },
      outlookHours: new Map() });
  },
  showDay() {},
});
const sky = document.querySelector(".home-sky");
sky.removeAttribute("data-forecast-loading");
document.getElementById("home-forecast-loading").hidden = true;
document.getElementById("home-place").textContent = "Bend";
document.getElementById("home-now").innerHTML =
  '<div class="home-current-summary"><div class="home-selected-values">39°</div><p class="home-condition">Cloudy</p></div>';
document.getElementById("home-week").hidden = false;
fitHomeWeatherCard(sky, document.querySelector(".home-scroll"));
carousel.reset(today);
carousel.forecast(Array.from({length: 11}, (_, i) => sample(shift(today, i), i)));
window.fixtureCarousel = carousel;
window.showHourlyOverview = () => {
  const graph = document.createElement("div");
  graph.className = "home-today-graphs";
  graph.append(...inlineTodayWeatherChart({
    hourly: Array.from({length: 24}, (_, hour) => [2 + Math.sin(hour / 4) * 5, hour % 5 ? 0 : 1, 0, 10 + hour / 2]),
    nowHour: 12.5,
    hasReadings: true,
  }));
  document.getElementById("home-now").append(graph);
};
window.testReady = true;
`;

const mimes = { js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", webp: "image/webp" };
const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://127.0.0.1").pathname;
  try {
    if (path === "/") {
      response.setHeader("Content-Type", "text/html");
      response.end(home);
    } else if (path === "/zoom-fixture.js") {
      response.setHeader("Content-Type", mimes.js);
      response.end(fixture);
    } else if (/^\/[\w./-]+\.(?:js|css|svg|webp|png)$/.test(path) && !path.includes("..")) {
      response.setHeader("Content-Type", mimes[path.split(".").at(-1)]);
      response.end(await readFile(new URL(path.slice(1), publicRoot)));
    } else {
      response.writeHead(404).end();
    }
  } catch {
    response.writeHead(404).end();
  }
});
let window;
async function measure() {
  await pause(250);
  return window.webContents.executeJavaScript(`(() => {
    const week = document.getElementById("home-week");
    const track = document.getElementById("home-day-track");
    const selected = track.querySelector('li:has(button[aria-pressed="true"])');
    const rect = selected.getBoundingClientRect();
    const bounds = track.getBoundingClientRect();
    const cell = track.querySelector(".revision-hits button[data-history-cell]");
    return {
      columns: Number(getComputedStyle(track).getPropertyValue("--carousel-columns")),
      rows: Number(getComputedStyle(week).getPropertyValue("--history-rows")),
      date: selected.dataset.date, visible: rect.left >= bounds.left - 2 && rect.right <= bounds.right + 2,
      width: rect.width, height: cell.getBoundingClientRect().height,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  })()`);
}
async function click(selector) {
  const { x, y } = await window.webContents.executeJavaScript(`(() => {
    const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x: Math.round(rect.left + rect.width/2), y: Math.round(rect.top + rect.height/2)};
  })()`);
  for (const type of ["mouseDown", "mouseUp"]) {
    window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1 });
  }
}
async function capture(name) {
  if (process.env.REG_QA_FORECAST_SCREENSHOTS) {
    const image = await window.webContents.capturePage();
    await writeFile(process.env.REG_QA_FORECAST_SCREENSHOTS + "/" + name + ".png", image.toPNG());
  }
}
async function run() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  window = new BrowserWindow({
    show: false,
    width: 390,
    height: 844,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(origin + "/") }));
  await window.loadURL(origin + "/");
  window.setContentSize(390, 844);
  for (let i = 0; i < 120; i++) {
    if (await window.webContents.executeJavaScript('innerWidth === 390 && window.testReady && !!document.querySelector(".revision-hits")'))
      break;
    await pause(50);
  }
  const normal = await measure();
  assert.equal(normal.columns, 4);
  assert.equal(normal.date, "2026-12-20");
  await capture("zoom-default");
  assert.ok(normal.visible && !normal.overflow, JSON.stringify(normal));
  await click("[data-grid-zoom-in]");
  const close = await measure();
  assert.equal(close.columns, 3);
  assert.ok(close.rows < normal.rows && close.width > normal.width && close.height > normal.height);
  assert.equal(close.date, normal.date);
  assert.ok(close.visible);
  await capture("zoom-in");
  for (let i = 0; i < 3; i++) {
    await click("[data-grid-zoom-out]");
    await pause(100);
  }
  const wide = await measure();
  assert.equal(wide.columns, 8);
  assert.ok(wide.rows > close.rows && wide.width < close.width && wide.height < close.height);
  assert.equal(wide.date, normal.date);
  assert.ok(wide.visible && !wide.overflow);
  await capture("zoom-out");
  await window.webContents.executeJavaScript('window.fixtureCarousel.selectFromHistory("2026-12-25")');
  await click("[data-grid-zoom-in]");
  const later = await measure();
  assert.equal(later.date, "2026-12-25");
  assert.ok(later.visible);
  await window.webContents.executeJavaScript('window.fixtureCarousel.selectFromHistory("2026-12-20"); window.showHourlyOverview()');
  await pause(250);
  await click("[data-grid-zoom-in]");
  await pause(250);
  window.setContentSize(390, 500);
  await pause(400);
  const compact = await window.webContents.executeJavaScript(`(() => {
    const scroll = document.querySelector(".home-scroll");
    const now = document.querySelector("#home-now");
    const chart = now.querySelector(".home-hourly-overview");
    const grid = document.querySelector("#home-forecast-history");
    const visible = element => element.getBoundingClientRect().height > 0 && getComputedStyle(element).display !== "none";
    const result = {
      current: visible(now.querySelector(".home-selected-values")),
      hourly: visible(chart),
      forecast: visible(grid),
      toggle: !!document.querySelector(".home-card-fit-switch,[data-fit-pane]"),
      scrollable: scroll.scrollHeight > scroll.clientHeight,
      height: innerHeight,
      gridHeight: grid.getBoundingClientRect().height,
    };
    scroll.scrollTop = 0;
    return result;
  })()`);
  assert.equal(compact.height, 500);
  assert.ok(compact.current && compact.hourly && compact.forecast && compact.scrollable && !compact.toggle, JSON.stringify(compact));
  await capture("now-and-forecast-top");
  const reachable = await window.webContents.executeJavaScript(`(() => {
    const scroll = document.querySelector(".home-scroll");
    const grid = document.querySelector("#home-forecast-history");
    grid.scrollIntoView({ block: "end" });
    return { scrollTop: scroll.scrollTop, bottom: grid.getBoundingClientRect().bottom, viewportBottom: scroll.getBoundingClientRect().bottom };
  })()`);
  await pause(300);
  assert.ok(reachable.scrollTop > 0 && reachable.bottom <= reachable.viewportBottom + 2, JSON.stringify(reachable));
  await capture("now-and-forecast-grid");
  window.setContentSize(390, 844);
  await window.webContents.executeJavaScript('document.querySelector(".home-scroll").scrollTop=0');
  await pause(350);
  await capture("now-and-forecast-phone");
  console.log({ normal, close, wide, later, compact, reachable });
}
const timer = setTimeout(() => app.exit(1), 20000);
void run().then(
  () => finish(0),
  (error) => {
    console.error(error);
    finish(1);
  },
);
function finish(code) {
  clearTimeout(timer);
  window?.destroy();
  server.close();
  app.exit(code);
}
app.on("window-all-closed", () => {});
