import { resolveWeatherDate } from "./weather-path.js";

const names = ["home", "knots", "guide"];
const dates = { type:"string", description:"Calendar date (YYYY-MM-DD), today, tomorrow or yesterday, in local weather time." };
const schema = (properties, required = []) => ({ type:"object", additionalProperties:false, properties, required });
const annotations = readOnlyHint => ({ readOnlyHint, consequentialHint:false, untrustedContentHint:true });
const invalid = message => { throw new Error(message); };
const data = (raw, fields) => {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !fields.includes(k))) invalid("Invalid weather tool arguments.");
  return raw;
};
function day(value, today) {
  const raw = value === undefined ? "today" : value;
  if (typeof raw !== "string" || !/^(?:today|tomorrow|yesterday|\d{4}-\d\d-\d\d)$/.test(raw)) invalid("Use today, tomorrow, yesterday, or YYYY-MM-DD.");
  const date = resolveWeatherDate(raw, today);
  if (!date || date < "1940-01-01") invalid("That date is invalid or outside the available archive.");
  return date;
}
function place(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > 100 ||
      !/^[\p{L}\p{M}][\p{L}\p{M}’'., -]*$/u.test(value) || value.split(",").length > 3 ||
      value.split(",").some(part => !part.trim())) invalid("Use a public place name, not an address or coordinates.");
  return value.trim();
}
const serialize = value => ({ content:[{ type:"text", text:JSON.stringify(value) }] });
const speakable = value => typeof value === "string" && /^[\p{L}\p{M}\d ()·:.,+&/'’%-]{1,100}$/u.test(value) ? value : null;
const number = value => Number.isFinite(value) ? value : null;
const wrap = fn => async (input, options) => {
  const signal = options?.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const result = await fn(input, signal);
  signal.throwIfAborted();
  return serialize(result);
};
export function weatherWebMcpTools({ today, readDay, openWeather, openScreen }) {
  return [
    {
      name:"read_weather_day",
      description:"Read a day’s weather for the place currently selected in Regardless. Reads an observed day or a forecast without changing the view. Returns temperatures in Celsius; missing values are null. To switch places first, use open_weather_view.",
      annotations:annotations(true),
      inputSchema:schema({ date:dates, source:{ type:"string", enum:["auto","observed","forecast"] } }),
      execute:wrap(async (raw,signal)=>{
        const input = data(raw, ["date","source"]), local = today();
        const date = day(input.date,local), source = input.source === undefined ? "auto" : input.source;
        if (!["auto","observed","forecast"].includes(source) || (source==="observed" && date>local) ||
            (source==="forecast" && date<local)) invalid("Use observations for earlier days or a forecast for today or later.");
        const model = await readDay({view:"day",date,source,metric:"all"},signal);
        const reading = model?.day;
        if (model?.missing || !reading || reading.date!==date) return {status:"unavailable",date};
        return {status:"ready", date, label:speakable(model.label), source:speakable(model.source),
          highC:number(reading.high), lowC:number(reading.low)};
      }),
    },
    {
      name:"open_weather_view",
      description:"Open the weather grid, a day, forecast history or offshore waves in the current tab. Optional public city or beach; if ambiguous, use city and region. Does not start an AI chat.",
      annotations:annotations(false),
      inputSchema:schema({ view:{type:"string",enum:["forecast","day","history","surf"]}, date:dates,
        place:{type:"string",maxLength:100,description:"Public city or beach name, optionally with region and country."} }, ["view"]),
      execute:wrap(async(raw,signal)=>{
        const input = data(raw,["view","date","place"]);
        if (!["forecast","day","history","surf"].includes(input.view)) invalid("Choose forecast, day, history or surf.");
        if (input.view==="forecast" && input.date!==undefined) invalid("Choose the day view to open a specific date.");
        const location = place(input.place), local = today(), relative = input.date ?? "today";
        const card = input.view==="forecast" ? {view:"forecast"} :
          {view:input.view==="surf" ? "marine" : input.view,date:day(relative,local),metric:"all",source:"auto"};
        if (location) {
          card.location = location;
          if (card.date && /^(today|tomorrow|yesterday)$/.test(relative)) card.locationDate = relative;
        }
        const opened = await openWeather(card,signal);
        return {status:"opened",view:opened?.card?.view ?? card.view,...(opened?.card?.date ? {date:opened.card.date} : {})};
      }),
    },
    {
      name:"open_regardless_screen",
      description:"Open today’s weather, the knot library, or the weather grid walkthrough in the current tab.",
      annotations:annotations(false),
      inputSchema:schema({ screen:{type:"string",enum:names} },["screen"]),
      execute:wrap(async(raw,signal)=>{
        const {screen} = data(raw,["screen"]);
        if (!names.includes(screen)) invalid("Choose home, knots or guide.");
        return {screen,message:await openScreen(screen,signal)};
      }),
    },
  ];
}

export function mountWeatherWebMcp(handlers, doc = globalThis.document) {
  // Earlier Chrome used Navigator; newer releases use Document. No polyfill,
  // remote registry, cross-origin exposure, or fallback network request.
  const context = doc?.modelContext ?? doc?.defaultView?.navigator?.modelContext;
  if (!doc?.defaultView || doc.defaultView.top !== doc.defaultView ||
      typeof context?.registerTool !== "function") return Promise.resolve([]);
  const ready = Promise.allSettled(weatherWebMcpTools(handlers).map(tool =>
    Promise.resolve().then(() => context.registerTool(tool))));
  try { context.waitForToolsUntil?.(ready); } catch { /* Old browsers need no readiness hint. */ }
  return ready;
}
