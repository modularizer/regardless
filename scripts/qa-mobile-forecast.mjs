/** Chromium entry check: electron --ozone-platform=headless scripts/qa-mobile-forecast.mjs */
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";

const publicRoot = new URL("../public/", import.meta.url);
const home = (await readFile(new URL("home.html", publicRoot), "utf8"))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
  .replace("<html lang=\"en\">", '<html lang="en" data-runtime="browser">')
  .replace("</body>", '<script type="module" src="/fixture.js"></script></body>');
const fixture = `
import "/server-connect.js";
import { mountHomeForecastHistory } from "/home-forecast-history.js";
import { setWeatherPreviewEventHandler, todayWeatherTimeline } from "/home-weather-preview.js";
import { homeHourlyStrip, mountHourlyTrack } from "/home-day-tile.js";
setWeatherPreviewEventHandler(() => { window.testCalendarOpened = true; });
document.getElementById("home-week").hidden = false;
const label = document.getElementById("home-sun-moon");
label.hidden = false;
for (const value of ["☀ 7:37a","☀ 4:30p","☾ 2:02p","☾ 5:06a","◐"]) {
  const span = document.createElement("span");
  span.className = "home-sun-moon-item";
  span.textContent = value;
  label.append(span);
}
document.querySelector("#home-today").hidden = false;
document.querySelector("#home-now").innerHTML = '<div class="home-current-summary"><div class="home-selected-values">30°</div><p class="home-condition">Heavy snow</p></div>';
const today = "2026-12-20";
const dense = new URLSearchParams(location.search).has("dense");
const stack = Array.from({length:9}, (_,i) => {
  const date = new Date(Date.parse(today) + i * 86400000).toISOString().slice(0,10);
  return {date,condition:i===1?"snow":i===2?"rain":"clear",high:3,low:-4,
    rainMm:i===2?5:0,snowfallCm:i===1?5.84:0,
    ...(i===1 ? {snowpack:{startMm:50,endMm:138.9,changeMm:88.9},snowAccumulationMm:88.9,source:"Open-Meteo"} : {}),forecastLead:i,daylight:[{from:.25,to:.75}]};
});
const hours = new Map(stack.map(day => [day.date, Array.from({length:24},(_,h)=>({
  time:day.date+"T"+String(h).padStart(2,"0")+":00",
  condition:h>7&&h<18?day.condition:"clear",snowfallCm:h>7&&h<18?day.snowfallCm/8:0,
  rainMm:h>7&&h<18?day.rainMm/8:0,temperature:-1,
}))]));
const instant = new Date("2026-12-21T03:30:00Z");
const timezone = "America/Los_Angeles";
const forecast = Array.from({ length: 24 }, (_, hour) => [hour / 2, 0, hour > 19 ? .3 : 0, 14]);
const report = {
  anchors: ["2026-12-21T01:00:00Z", "2026-12-21T02:00:00Z", "2026-12-21T03:00:00Z"],
  actualHours: [[7, null, null, 12], [6, null, null, 16], [99, null, null, 90]],
};
function todayDetail(day, detail) {
  const timeline = todayWeatherTimeline(forecast, null, today, timezone, instant);
  return {
    day, date: today, label: "Today · Readings and forecast", ...detail, showHourly: true,
    timeline, hourly: timeline.hourly, readingsLoading: true,
    loadTimeline: async () => todayWeatherTimeline(forecast, report, today, timezone, instant),
  };
}
const todaySeries = todayWeatherTimeline(forecast, report, today, timezone, instant);
window.testTodaySeries = todaySeries;
const strip = homeHourlyStrip(hours.get(today), { date: today, timezone,
  current: { time: today + "T19:30", temperature: 9, condition: "cloudy" },
  detail: model => todayDetail(stack[0], model) });
document.getElementById("home-now").append(mountHourlyTrack(strip).panel);
const history = mountHomeForecastHistory({
  load: async () => ({
    dates: dense ? stack.map(day => day.date) : [],
    forecasts: dense ? Array.from({length:10}, (_, row) => ({
      lead:row + 1, days:stack.map((day, col) => ({
        ...day, condition:["rain", "snow", "cloudy"][(row+col)%3], high:col % 2 ? -31 : 40, low:-41,
        temperatureEstimated:col%2===1, rainMm:32, snowfallCm:35, windKmh:58, gustKmh:120,
      })),
    })) : [],
  }), timezone:()=> "America/Los_Angeles", selectDate(){},
});
let tick;
function show(){
  const track=document.querySelector("#home-day-track");
  const width=track.getBoundingClientRect().width/(innerWidth>=390?8:7);
  const shownToday = dense ? stack[4].date : today;
  const readings = dense ? stack.map((day, i) => ({...day, high:i%2 ? -31 : 40, low:-41,
    temperatureEstimated:i%2===1, rainMm:32, snowfallCm:35, windKmh:58, gustKmh:120})) : stack;
  history.show("fixture",{ stack:readings,width,offset:0,visible:stack.map(day=>day.date),today:shownToday,selected:shownToday,end:stack.at(-1).date,
    todayDetail, current:{date:today,condition:"clear",temperature:4,high:4,low:0}, outlookHours:hours, includeLatest:false });
}
window.addEventListener("resize",()=>{clearTimeout(tick);tick=setTimeout(show,20)});
show();window.testReady=true;
`;
const mimes = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", webp: "image/webp", png: "image/png" };
const originServer = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (path === "/here") {
    res.setHeader("Content-Type", "text/html");
    res.end(home);
  } else if (path === "/fixture.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(fixture);
  } else if (/^\/[\w./-]+\.(?:js|css|svg|webp|png)$/.test(path) && !path.includes("..")) {
    try {
      const data = await readFile(new URL(path.slice(1), publicRoot));
      res.setHeader("Content-Type", mimes[path.split(".").at(-1)]);
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  } else {
    res.writeHead(404).end();
  }
});
let window;
async function sees(expression, label) {
  for (let i = 0; i < 100; i++) {
    if (await window.webContents.executeJavaScript(expression)) return;
    await pause(25);
  }
  console.error(await window.webContents.executeJavaScript("JSON.stringify({ready:window.testReady,script:[...document.scripts].map(x=>x.src),w:document.querySelector('#home-forecast-history')?.clientWidth,h:document.querySelector('#home-forecast-history')?.hidden,place:location.href,cues:document.querySelector('.home-outlook-cues')?.children.length,strip:!!document.querySelector('.home-history-strip'),styles:[...document.styleSheets].length})"));
  throw new Error(label);
}
async function run() {
  await app.whenReady();
  await new Promise(resolve => originServer.listen(0,"127.0.0.1",resolve));
  const localhost = "http://127.0.0.1:" + originServer.address().port;
  window = new BrowserWindow({show:false,width:390,height:850,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const issues=[];
  window.webContents.on("console-message",event=>{if(event.level==="error"){issues.push(event.message);console.error(event.message,event.sourceId)}});
  window.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(localhost+"/")}));
  await window.loadURL(localhost+"/here");
  window.setSize(390,850);
  await sees("window.testReady && !!document.querySelector('.latest-outlook-scene')","The actual forecast renderer did not mount: "+issues.join("; "));
  for (const width of [320, 360, 390, 430]) {
    window.setSize(width,850);
    await pause(100);
    const metrics=await window.webContents.executeJavaScript(`(()=>{
      const rect=sel=>document.querySelector(sel).getBoundingClientRect();
      const symbol=rect('[data-outlook-date="2026-12-21"]');
      const cell=rect('[data-history-cell="2026-12-21:1"]');
      const sky=rect("#home-sun-moon"),tools=rect(".home-date-tools");
      const canvas=document.querySelector(".latest-outlook-scene");
      const layout=canvas.getBoundingClientRect();
      return {width:innerWidth,spaced:tools.bottom<=sky.top+1,
        aligned:Math.abs((symbol.left+symbol.right-cell.left-cell.right)/2)<2,
        above:symbol.bottom<=cell.top+1,timed:canvas.dataset.timedWeather,
        fullWidth:Math.abs(layout.width-canvas.parentElement.getBoundingClientRect().width)<1,
        phaseClipped:sky.right>innerWidth+1 || document.documentElement.scrollWidth>innerWidth+1,
        syncNotOverlaid:getComputedStyle(document.querySelector(".server-fab")).position!=="fixed",
        syncHidden:!document.querySelector(".server-fab").checkVisibility()};
    })()`);
    assert.ok(metrics.spaced&&metrics.aligned&&metrics.above&&metrics.fullWidth&&!metrics.phaseClipped&&metrics.syncNotOverlaid&&metrics.syncHidden,JSON.stringify(metrics));
    assert.match(metrics.timed,/2026-12-21:snow/);
    assert.match(metrics.timed,/2026-12-22:rain/);
  }
  await window.webContents.executeJavaScript(`(() => {
    document.querySelector('[data-history-cell="2026-12-21:1"]').click();
    const panel = document.querySelector("#weather-cell-preview");
    // Reproduce the shared corner when a tall forecast chart reaches the top of the viewport.
    Object.assign(panel.style, { top: "9px", left: "9px", width: "calc(100vw - 18px)" });
  })()`);
  const snow = await window.webContents.executeJavaScript('document.querySelector("#weather-cell-preview").innerText');
  assert.match(snow, /Snowfall\s+2\.3 in/);
  assert.match(snow, /Snowpack\s+2 → 5\.5 in/);
  assert.match(snow, /Depth change\s+\+3\.5 in/);
  assert.doesNotMatch(snow, /whether it sticks or melts/);
  const info = await window.webContents.executeJavaScript(`(() => {
    const button = document.querySelector('#weather-cell-preview button[data-snow-metric="Snowfall"]');
    const rect = button.getBoundingClientRect();
    return {
      expanded: button.getAttribute("aria-expanded"),
      x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
    };
  })()`);
  assert.equal(info.expanded, "false");
  for (const type of ["mouseDown", "mouseUp"])
    window.webContents.sendInputEvent({ type, x: info.x, y: info.y, button: "left", clickCount: 1 });
  await sees(`(() => {
    const button = document.querySelector('#weather-cell-preview button[data-snow-metric="Snowfall"]');
    const note = document.getElementById(button.getAttribute("aria-controls"));
    return button.getAttribute("aria-expanded") === "true" && !note.hidden &&
      note.textContent.includes("whether it sticks or melts") && note.textContent.includes("including older snow") &&
      note.textContent.includes("fixed 7:1") && note.textContent.includes("Treat the two estimates separately");
  })()`, "Tapping the snow info control did not explain both numbers");
  await window.webContents.executeJavaScript(`(() => {
    const panel = document.querySelector("#weather-cell-preview");
    panel.querySelector('button[data-snow-metric="Snowpack"]').click();
    Object.assign(panel.style, { top: "9px", left: "9px", width: "calc(100vw - 18px)" });
  })()`);
  assert.equal(await window.webContents.executeJavaScript('document.querySelector(".weather-preview-snow-explanation").hidden'), true);
  const hit = await window.webContents.executeJavaScript(`(() => {
    const button = document.querySelector("#weather-cell-preview .weather-preview-calendar");
    const help = document.querySelector("#forecast-coach-open").getBoundingClientRect();
    const r = button.getBoundingClientRect();
    const x = (Math.max(r.left, help.left) + Math.min(r.right, help.right)) / 2;
    const y = (Math.max(r.top, help.top) + Math.min(r.bottom, help.bottom)) / 2;
    if (!(x > help.left && x < help.right && y > help.top && y < help.bottom &&
          x > r.left && x < r.right && y > r.top && y < r.bottom)) throw Error("No overlap in corner fixture");
    return { x: Math.round(x), y: Math.round(y), calendar: button.contains(document.elementFromPoint(x, y)) };
  })()`);
  assert.ok(hit.calendar, "The fixed help icon covers the forecast panel's calendar button");
  window.webContents.sendInputEvent({ type: "mouseDown", x: hit.x, y: hit.y, button: "left", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseUp", x: hit.x, y: hit.y, button: "left", clickCount: 1 });
  await sees("window.testCalendarOpened && document.querySelector('#weather-cell-preview').hidden", "The forecast panel did not receive the click");
  const series = await window.webContents.executeJavaScript("window.testTodaySeries");
  assert.equal(series.nowHour, 19.5, "Now must be in the weather location's timezone");
  assert.deepEqual(series.hourly.slice(16,21).map(row => row?.[0] ?? null), [null, 7, 6, null, 10],
    "Past forecast is not an observation; incomplete and missing observations stay missing");
  await window.webContents.executeJavaScript(`document.querySelector('[data-history-cell="2026-12-20:0"]').click()`);
  await sees(`(() => {
    const dialog = document.querySelector("dialog.weather-detail-dialog");
    return dialog?.matches(":modal") && dialog.querySelectorAll("[data-chart-now]").length >= 3 &&
      dialog.querySelector("[data-hour-series=reading]") && dialog.querySelector("[data-hour-series=forecast]") &&
      dialog.querySelector(".weather-preview-series-key").textContent.includes("Solid: readings");
  })()`, "Today's actual grid cell did not open a mixed readings-and-forecast modal");
  await window.webContents.executeJavaScript('document.querySelector(".weather-detail-close").click()');
  await sees('!document.querySelector("dialog.weather-detail-dialog")', "Close should return to the grid");
  await window.webContents.executeJavaScript(`document.querySelector('.home-hour:has(time[datetime="2026-12-20T20:00"])').click()`);
  await sees(`(() => {
    const dialog = document.querySelector("dialog.weather-detail-dialog");
    return dialog?.matches(":modal") && dialog.querySelector(".weather-preview-kind").textContent === "8 PM · Forecast" &&
      dialog.querySelector(".weather-preview-stats") && dialog.querySelector("[data-chart-now]");
  })()`, "The evening hourly tile did not open full forecast detail");
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  await sees('!document.querySelector("dialog.weather-detail-dialog")', "Escape should dismiss the forecast modal");
  await window.webContents.executeJavaScript('document.querySelector("#home-forecast-menu").hidden=false;document.querySelector(".server-fab").click()');
  await sees('document.querySelector("#server-connection-panel")?.open',"Pairing is not reachable from forecast options");
  await window.loadURL(localhost+"/here?dense");
  await sees(`window.testReady && !!document.querySelector('[data-history-cell$=":10"] .revision-cell-temperatures')`,
    "The ten-lead temperature fixture did not mount");
  for (const width of [320, 360, 390, 430]) {
    window.setSize(width, 750);
    await pause(100);
    const {clipped, count} = await window.webContents.executeJavaScript(`(() => {
      const visible = [...document.querySelectorAll(".revision-cell-temperatures")].filter(temps => {
        const cell = temps.closest("button").getBoundingClientRect();
        return temps.checkVisibility() && cell.left >= 0 && cell.right <= innerWidth;
      });
      const clipped = [];
      for (const temperatures of visible) {
        const mark = temperatures.parentElement.getBoundingClientRect();
        const cell = temperatures.closest("button");
        const hit = cell.getBoundingClientRect();
        for (const label of temperatures.children) {
          const range = document.createRange();
          range.selectNodeContents(label);
          const rect = range.getBoundingClientRect();
          if (rect.top < mark.top - .25 || rect.bottom > mark.bottom + .25 ||
              rect.left < Math.max(mark.left, hit.left) - .25 || rect.right > Math.min(mark.right, hit.right) + .25)
            clipped.push([cell.dataset.historyCell, label.textContent]);
        }
      }
      return {clipped, count:visible.length};
    })()`);
    assert.ok(count >= 30, "Test must exercise a dense rendered grid");
    assert.deepEqual(clipped, [], "Forecast temperatures were clipped at " + width + "px");
    if (process.env.REG_QA_FORECAST_SCREENSHOTS && (width === 360 || width === 390)) {
      const shot = await window.webContents.capturePage();
      await writeFile(process.env.REG_QA_FORECAST_SCREENSHOTS + "/forecast-" + width + ".png", shot.toPNG());
    }
  }
  console.log("Four phone widths: sky and controls do not overlap, forecast temperatures fit, and archive pairing never covers Ask.");
}
const timer=setTimeout(()=>app.exit(1),20000);
void run().then(()=>finish(0),error=>{console.error(error); finish(1)});
function finish(code){clearTimeout(timer);window?.destroy();originServer.close();app.exit(code)}
app.on("window-all-closed",()=>{});
