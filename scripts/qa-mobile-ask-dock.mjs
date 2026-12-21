/** Run with Electron: electron --ozone-platform=headless scripts/qa-mobile-ask-dock.mjs */
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";

const publicRoot = new URL("../public/", import.meta.url);
const home = (await readFile(new URL("home.html", publicRoot), "utf8"))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
  .replace("<html lang=\"en\">", '<html lang="en" data-runtime="browser">')
  .replace("</body>", '<script type="module" src="/fixture.js"></script></body>');
// Mount the real Ask component, but keep the model catalog and speech local to the test.
const fixture = `
// Exercise the Android speech lifecycle without recording or using a speech service.
Object.defineProperty(navigator, "userAgentData", { value: { mobile: true } });
window.SpeechRecognition = class {
  start() { window.fixtureSpeech = this; this.onstart(); }
  stop() { this.onend(); }
  abort() { this.onend(); }
};
window.fixtureWords = (text, isFinal = false) =>
  window.fixtureSpeech.onresult({ results: [Object.assign([{ transcript: text }], { isFinal })] });
try { const { mountHomeAsk } = await import("/home-ask.js");
const { mountHomeWeatherSearch } = await import("/home-weather-search.js");
const place = { name: "Near me", latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles" };
const today = () => "2026-12-20";
window.weatherCalls = [];
const measured = [17, 18, 19].map(n => ({
  date: "2026-12-" + n, kind: "station", snowfallCm: n - 16, source: "Fixture weather station", distanceKm: 3,
}));
const search = mountHomeWeatherSearch({
  panel: document.querySelector("#home-weather-search"), today, place: () => place,
  query: () => ({}),
  fetchData: async (endpoint) => {
    const [name, query] = endpoint.split("?");
    const params = Object.fromEntries(new URLSearchParams(query));
    window.weatherCalls.push({ name, params });
    if (name !== "homePastWeather" || params.observationSource !== "station") throw Error("Unexpected lookup");
    const first = new Date(Date.parse(params.end) - (Number(params.count) - 1) * 86400000).toISOString().slice(0, 10);
    return { days: measured.filter(({ date }) => date >= first && date <= params.end) };
  },
});
mountHomeAsk({
  homeContext: () => ({ place, prefix: "/here" }),
  open: async (card, signal) => {
    const answer = await search(card.path, signal);
    window.weatherAnswer = answer;
    return { card, answer };
  },
  context: () => ({ today: "2026-12-20" }), profile: "fixture",
  readModels: async () => ({ models: [
    { id: "browser-device", label: "Fixture model", ready: true, local: true },
    { id: "browser-groq", label: "openai/gpt-oss-20b", ready: true },
  ] }),
  plan: async ({ model }) => {
    if (model !== "browser-groq") throw Error("Wrong fixture model");
    window.groqRequests = (window.groqRequests ?? 0) + 1;
    throw Object.assign(Error("private fixture provider response"), {askStatusCode:429});
  },
});
window.askDockReady = true; } catch(error) { window.fixtureError = String(error.stack ?? error); }
`;
const mime = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (path === "/here") return res.writeHead(200, { "Content-Type": mime.html }).end(home);
  if (path === "/fixture.js") return res.writeHead(200, { "Content-Type": mime.js }).end(fixture);
  // The fixture does not load provider credentials or contact an inference service.
  if (path === "/home-ask-checksum.js") return res.writeHead(200, { "Content-Type": mime.js }).end("export const checksum = () => null;");
  const type = mime[path.split(".").at(-1)];
  if (!type || !/^\/[\w./-]+$/.test(path) || path.includes("..")) return res.writeHead(404).end();
  try {
    const file = await readFile(new URL(path.slice(1), publicRoot));
    res.writeHead(200, { "Content-Type": type }).end(file);
  } catch {
    console.error("Missing fixture asset", path); res.writeHead(404).end();
  }
});

let win;
const js = (code) => win.webContents.executeJavaScript(code);
async function until(code, message) {
  for (let i = 0; i < 80; i++) {
    if (await js(code)) return;
    await pause(25);
  }
  console.error(await js('({ready:window.askDockReady,error:window.fixtureError,label:document.querySelector("#home-ask-model span")?.textContent,scripts:[...document.scripts].map(s=>s.src)})'));
  throw new Error(message);
}
async function askStatusKeepsOneRow(inputWidth) {
  for (const state of ["busy", "error"]) {
    const layout = await js(`((state) => {
      const query = (selector) => document.querySelector(selector);
      const action = query(".home-ask-mobile-action");
      const reply = query(".home-ask-mobile-reply");
      const send = query("[data-ask-send]");
      // Inject retry and failure states into the production Ask surfaces, not a test layout.
      action.innerHTML = '<div class="home-ask-plan-preview"><small>AI attempted · 2 steps</small><span>Checking the model’s plan against your request</span></div><button class="home-ask-plan-icon" aria-label="Plan details">?</button>';
      action.hidden = state !== "busy";
      reply.hidden = false;
      reply.textContent = state === "busy" ? "Checking another plan…" :
        "Couldn’t check that forecast. Try a different available model, or try an exact weather search.";
      send.type = state === "busy" ? "button" : "submit";
      const rect = (selector) => query(selector).getBoundingClientRect().toJSON();
      return {
        settings: rect(".home-ask-model-picker"), field: rect("#home-ask-composer textarea"),
        mic: rect("[data-ask-mic]"), send: rect("[data-ask-send]"), form: rect("#home-ask-composer"),
        status: reply.getBoundingClientRect().toJSON(), plan: rect(".home-ask-mobile-action .home-ask-plan-icon"),
        unboxed: getComputedStyle(reply).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(reply).borderTopWidth === "0px",
      };
    })(${JSON.stringify(state)})`);
    assert.ok(layout.settings.right <= layout.field.left && layout.field.right <= layout.mic.left &&
      layout.mic.right <= layout.send.left && Math.abs(layout.settings.top - layout.field.top) <= 10 &&
      Math.abs(layout.mic.top - layout.field.top) <= 3 && Math.abs(layout.send.top - layout.field.top) <= 3 &&
      Math.abs(layout.field.width - inputWidth) <= 1, JSON.stringify({ state, layout, inputWidth }));
    assert.ok(layout.unboxed && layout.status.bottom <= layout.settings.top && layout.status.bottom <= layout.form.top &&
      layout.status.width >= layout.form.width, JSON.stringify({ state, layout }));
    if (state === "busy")
      assert.ok(layout.status.height <= 44 && Math.abs(layout.plan.top - layout.status.top) <= 6, JSON.stringify(layout));
  }
  await js(`document.querySelector(".home-ask-mobile-action").hidden = true;
    document.querySelector(".home-ask-mobile-reply").hidden = true;`);
}

async function checkDictationDock(width, idleWidth) {
  const question = "when was the last time we got three snow days in a row";
  const geometry = () => js(`(() => {
    const query = (s) => document.querySelector(s);
    const rect = (el) => el.getBoundingClientRect().toJSON();
    const form = query("#home-ask-composer");
    const notice = query(".home-ask-dictation-notice");
    const field = form.querySelector("textarea");
    const choices = query(".home-ask-mobile-clarification");
    return {
      notice: rect(notice), noticeHidden: notice.hidden,
      form: rect(form), field: rect(field), value: field.value,
      send: rect(form.querySelector("[data-ask-send]")), mic: rect(form.querySelector("[data-ask-mic]")),
      choices: rect(choices), scrollWidth: document.documentElement.scrollWidth,
    };
  })()`);
  const inBounds = (box) => {
    assert.ok(Math.abs(box.field.width - idleWidth) <= 1 && box.field.right <= box.mic.left &&
      box.send.right <= box.form.right && box.form.right <= width && box.scrollWidth === width &&
      box.field.height <= 82, JSON.stringify({ width, idleWidth, box }));
  };
  await js(`document.querySelector("[data-ask-mic]").click();
    fixtureWords(${JSON.stringify(question)});`);
  let box = await geometry();
  inBounds(box);
  assert.equal(box.value, question);
  assert.ok(!box.noticeHidden && box.notice.bottom <= box.form.top, JSON.stringify(box));
  await js(`fixtureWords(${JSON.stringify(question)}, true);
    document.querySelector("[data-ask-mic]").click();`);
  box = await geometry();
  inBounds(box);
  assert.equal(box.value, question);
  // Match the submitted mobile layout where a clarification and speech status coexist.
  await js(`(() => {
    const screen = document.querySelector(".home-ask-mobile-clarification");
    screen.textContent = "Which location would you like the snow data for?";
    screen.hidden = false;
  })()`);
  box = await geometry();
  inBounds(box);
  assert.ok(box.choices.bottom <= box.form.top);
  await js(`(() => {
    const screen = document.querySelector(".home-ask-mobile-clarification");
    screen.hidden = true;
    const field = document.querySelector("#home-ask-composer textarea");
    field.value = "";
    field.dispatchEvent(new Event("input", {bubbles: true}));
  })()`);
}

async function run() {
  await app.whenReady();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = "http://127.0.0.1:" + server.address().port;
  win = new BrowserWindow({ show: false, width: 390, height: 750,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.on("console-message", (event) => {
    if (event.level === "error") console.error(event.message, event.sourceId);
  });
  win.webContents.session.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !details.url.startsWith(url + "/") }));
  await win.loadURL(url + "/here");
  await until("window.askDockReady && document.querySelector('#home-ask-model span').textContent.includes('Fixture model')", "Ask did not mount");
  // Keep both secondary actions visible at the narrowest width.
  await js(`document.querySelector(".home-ask-reset").hidden = false;
    document.querySelector("[data-ask-mic]").hidden = false;`);
  for (const width of [320, 360, 390, 430]) {
    win.setSize(width, 750);
    await until("innerWidth === " + width, "Window did not resize to " + width);
    await pause(72);
    const box = await js(`(() => {
      const node = (s) => document.querySelector(s);
      const rect = (s) => node(s).getBoundingClientRect().toJSON();
      return {
        width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        logo: rect(".home-wordmark-phone"), toolbar: rect(".home-date-tools"), card: rect(".home-sky"), field: rect("#home-ask-composer textarea"),
        toggle: rect("#home-ask-model"), dock: rect("#home-ask-mobile"),
        labelHidden: !node("#home-ask-model span").getClientRects().length,
        name: node("#home-ask-model").getAttribute("aria-label"),
        row: [...node(".home-date-tools").querySelectorAll(":scope > a, :scope > button:not([hidden])")]
          .filter((control) => control.getBoundingClientRect().width > 0)
          .map((control) => control.getBoundingClientRect().toJSON()),
        helpInRow: node("#forecast-coach-open").parentElement === node(".home-date-tools"),
        mainBottom: parseFloat(getComputedStyle(node(".home-main")).paddingBottom),
      };
    })()`);
    assert.equal(box.width, width);
    assert.ok(box.helpInRow && box.logo.width >= 30 && box.toolbar.height <= 46 && box.card.top - box.toolbar.bottom <= 5 && box.mainBottom <= 8, JSON.stringify(box));
    assert.ok(box.row.every((control, i) => control.top >= box.toolbar.top - 1 && control.bottom <= box.toolbar.bottom + 1 &&
      (i === 0 || control.left >= box.row[i - 1].right - 1) && control.right <= width), JSON.stringify(box));
    assert.ok(box.toggle.right <= box.field.left && Math.abs(box.toggle.top - box.field.top) <= 10 &&
      box.toggle.width >= 44 && box.toggle.height >= 44 && box.field.width >= 115 &&
      box.dock.height <= 67 && box.labelHidden && box.scrollWidth === width, JSON.stringify(box));
    assert.match(box.name, /^Ask model: Fixture model/);
    await checkDictationDock(width, box.field.width);
    await askStatusKeepsOneRow(box.field.width);
    await js("document.querySelector('#home-ask-model').click()");
    const popup = await js(`(() => {
      const el = document.querySelector("#home-ask-model-options"), r = el.getBoundingClientRect();
      const toggle = document.querySelector("#home-ask-model");
      return { open: !el.hidden && toggle.getAttribute("aria-expanded") === "true",
        focus: el.contains(document.activeElement), left: r.left, right: r.right, width: r.width, top: r.top,
        bottom: r.bottom, toggleTop: toggle.getBoundingClientRect().top };
    })()`);
    assert.ok(popup.open && popup.focus && popup.width >= 220 && popup.left >= 0 &&
      popup.right <= width && popup.top >= 0 && popup.bottom <= popup.toggleTop, JSON.stringify(popup));
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    assert.equal(await js("document.querySelector('#home-ask-model-options').hidden && document.activeElement.id==='home-ask-model'"), true);
  }
  win.setSize(320, 750);
  await until("innerWidth === 320", "The narrow toolbar test did not resize");
  assert.equal(await js(`(() => {
    const toolbar = document.querySelector(".home-date-tools");
    const ruler = toolbar.getBoundingClientRect();
    const actions = [...toolbar.querySelectorAll(":scope > button")];
    for (const button of actions) button.hidden = false;
    return actions.every((button) => {
      const box = button.getBoundingClientRect();
      return box.top >= ruler.top - 1 && box.bottom <= ruler.bottom + 1 && box.right <= innerWidth;
    });
  })()`), true, "Forecast, help and secondary controls must stay in a single line at 320px");

  await js(`(() => {
    document.querySelector("#home-ask-model").click();
    document.querySelector('#home-ask-model-options [data-choice="program:Groq API"]').click();
    document.querySelector('#home-ask-model-options [data-choice="browser-groq"]').click();
    const composer = document.querySelector("#home-ask-composer");
    const input = composer.querySelector("textarea");
    composer.querySelector("[data-ask-mic]").click();
    fixtureWords("Would a picnic be ruined by an ill-tempered wind?", true);
    composer.querySelector("[data-ask-mic]").click();
    composer.requestSubmit();
  })()`);
  await until(`(() => {
    const reply = document.querySelector(".home-ask-mobile-reply");
    return !reply.hidden && reply.textContent.startsWith("Groq is rate-limited") &&
      document.querySelector("#home-ask-composer textarea").getBoundingClientRect().width >= 115;
  })()`, "The rejected Groq request did not show a concise mobile error");
  assert.equal(await js('document.querySelector(".home-ask-dictation-notice").hidden'), true, "Clear dictation guidance once the draft is sent");
  assert.equal(await js("window.groqRequests"), 1, "Do not retry a rate limit");
  assert.equal(await js('document.querySelector(".home-ask-mobile-reply").textContent.includes("private fixture")'), false);

  // The exact dictated streak runs through the real Ask and weather search entry points,
  // including after a previous, unrelated model attempt.
  await js(`(() => {
    const form = document.querySelector("#home-ask-composer");
    form.querySelector("[data-ask-mic]").click();
    fixtureWords("when was the last time we got three snow days in a row", true);
    form.querySelector("[data-ask-send]").click();
  })()`);
  await until("window.weatherAnswer?.date === '2026-12-17'", "Dictated streak didn't open the measured archive");
  assert.equal(await js("window.groqRequests"), 1, "An exact weather streak should not need inference");
  assert.equal(await js('document.querySelector(".home-ask-mobile-clarification").hidden'), true);
  assert.equal(await js('document.querySelector(".home-ask-dictation-notice").hidden'), true);
  assert.deepEqual(await js(`[...document.querySelectorAll(".weather-match-sequence [data-ask-day]")]
    .map(link => link.dataset.askDay)`), ["2026-12-18", "2026-12-19"]);
  assert.equal(await js(`window.weatherCalls.length > 0 && window.weatherCalls.every(({ params }) =>
    params.latitude === "44.0582" && params.longitude === "-121.3153" && params.observationSource === "station" && params.dailyArchive === "snow" && !params.stormReports)`), true);

  await js(`(() => {
    document.querySelector("#home-ask-model").click();
    document.querySelector('#home-ask-model-options [data-choice=""]').click();
  })()`);
  assert.equal(await js("document.querySelector('#home-ask-model-options').hidden"), true);
  assert.equal(await js("document.querySelector('#home-ask-model').getAttribute('aria-label')"), "Ask model: AI off");

  win.setSize(1280, 800);
  await until("document.querySelector('#home-ask-input-area').parentElement.id==='home-ask'", "The composer did not return to the desktop rail");
  assert.equal(await js(`(() => {
    const toggle = document.querySelector("#home-ask-model"), input = document.querySelector("#home-ask-composer textarea");
    return Boolean(toggle.querySelector("span").getClientRects().length &&
      toggle.getBoundingClientRect().bottom <= input.getBoundingClientRect().top);
  })()`), true);
  console.log("320–430px: Ask stays in one row when idle, dictating, reviewing, retrying, or showing an error. Model selection, focus return, and desktop layout passed.");
}
const timer = setTimeout(() => app.exit(1), 15000);
void run().then(() => finish(0), (error) => { console.error(error); finish(1); });
function finish(code) { clearTimeout(timer); win?.destroy(); server.close(); app.exit(code); }
app.on("window-all-closed", () => {});
