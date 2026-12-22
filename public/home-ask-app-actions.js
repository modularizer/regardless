import { askLocationPrefix, resolveWeatherDate } from "./weather-path.js";

// These identifiers are product actions, not selectors, shell commands, or
// URLs. Models can choose only this vocabulary and the UI performs the action.
export const appActions=Object.freeze({
  home:"Restore today’s weather grid without clearing the conversation",
  knots:"Open the knot library",
  calendar:"Open the upcoming-events weather grid",
  surf:"Open waves near the current location",
  guide:"Open the interactive forecast-grid walkthrough",
  places:"Open the location picker",
  options:"Open forecast options",
  compare:"Compare weather across past years",
  storms:"Open storm changes without enabling an alert",
  daily:"Show days as forecast columns",
  hourly:"Show hours as forecast columns",
  moreHistory:"Show ten days of forecast lead history",
  lessHistory:"Show three days of forecast lead history",
  dark:"Use the existing dark appearance",
  light:"Use light appearance if available",
  celsius:"Show Celsius",
  fahrenheit:"Show Fahrenheit",
  fields:"Show weather fields",
  art:"Show forecast artwork",
  cells:"Show forecast cells",
  single:"Show one forecast row",
});
export const appActionIds=Object.freeze(Object.keys(appActions));
const keys=appActionIds;
export const describeAppActions=()=>keys.map(id=>id+" = "+appActions[id]).join("; ");
export const appActionAllowed=id=>typeof id==="string" && Object.hasOwn(appActions,id);
const normalized=text=>text.trim().replace(/[?!.]+$/,"").replace(/^please\s+/i,"");
const command=/^(?:(?:show|open|take|bring|go|return|get|switch|change|set|turn|use|enable|put|make|move|display|back|launch|pull)\b)/i;
const instruction=/^(?:can you |could you |would you |i want you to |would you please )/i;
const helpRequest=/^(?:what (?:does|do|is|are)\b|how (?:do|can|should|to)\b|(?:help|explain|teach)\b)/i;

export function askAppControlQuestion(raw) {
  if(typeof raw!=="string")return false;
  const q=normalized(raw).replace(instruction,"");
  return command.test(q) && /\b(?:home|knots?|calendar|events|surf|tutorial|walkthrough|guide|settings|options|rope|places|locations?|storms?|history|columns|compare years|theme|mode|appearance|dark|light|celsius|fahrenheit|units|forecast grid|weather fields|forecast artwork|forecast cells|single row)\b/i.test(q);
}

const actionCues={
  home:/\b(?:home|weather screen|weather grid|main forecast)\b/i, knots:/\b(?:knots?|ropes?)\b/i,
  calendar:/\b(?:calendar|events?)\b/i, surf:/\b(?:surf|waves?)\b/i,
  guide:/\b(?:tutorial|guide|walkthrough)\b/i, places:/\b(?:places?|locations?|cities)\b/i,
  options:/\b(?:options|settings)\b/i, dark:/\bdark\b/i, light:/\blight\b/i,
  celsius:/\bcelsius\b|°c\b/i, fahrenheit:/\bfahrenheit\b|°f\b/i,
  fields:/\bfields\b/i, art:/\b(?:art|artwork)\b/i, cells:/\bcells\b/i, single:/\b(?:single|one) row\b/i,
  compare:/\b(?:compare|comparison|past years)\b/i, storms:/\bstorms?\b/i, daily:/\b(?:daily|days)\b/i,
  hourly:/\b(?:hourly|hours)\b/i, moreHistory:/\b(?:ten|10)\b/i, lessHistory:/\b(?:three|3)\b/i,
};
export function authorizesAskAppAction(id,question) {
  return appActionAllowed(id) && askAppControlQuestion(question) && actionCues[id]?.test(question);
}

export function localAppHelp(raw) {
  const q=normalized(raw);
  if(!helpRequest.test(q) && !/^help$/i.test(q))return null;
  if(/\b(?:see|open|show|find|check)\s+(?:the )?(?:weather|forecast)?\s*(?:for )?(?:today|yesterday|tomorrow)\b/i.test(q) ||
     /\b(?:today|yesterday|tomorrow).s (?:weather|forecast)\b/i.test(q)) {
    const day=/\b(today|yesterday|tomorrow)\b/i.exec(q)?.[1]?.toLowerCase();
    if(day)return "Tap "+day+"’s date in the grid, or say “Show me "+day+".”";
  }
  if(/\b(?:grid|forecast history|colors|cells|rows|columns)\b/i.test(q))
    return "Each column is a date. The latest forecast is at the top; older forecasts below show what was predicted farther out. Past dates also show recorded weather where available. Tap a cell for its readings, or tap ? for the walkthrough.";
  if(/\bknots?\b/i.test(q))return "Tap the knot icon in the toolbar, or ask “Show me knots.” Tap the weather icon to switch back.";
  if(/\b(?:surf|waves?|beach)\b/i.test(q))return "Tap the wave icon, or ask for waves at a named beach. The forecast shows offshore waves, not breaking surf.";
  if(/\b(?:temperature units?|celsius|fahrenheit)\b/i.test(q))return "In forecast options (…), choose °C or °F. You can also say “Use Celsius.”";
  if(/\b(?:saved chats?|chat history)\b/i.test(q))return "Open Chat settings and choose Saved chats.";
  if(/\b(?:location|city|place)\b/i.test(q))return "Tap the place name, or say “Switch to” followed by a city.";
  if(/\b(?:home|weather screen)\b/i.test(q))return "Say “Go back home” to open today’s grid without clearing the chat.";
  if(/\b(?:dark mode|light mode|theme)\b/i.test(q))return "The weather screen already uses a dark theme. There’s no light-theme switch here.";
  if(/^(?:help|how (?:do|can) i use (?:this|the) app|what can (?:you|i) do(?: here)?)$/i.test(q))
    return "Ask for a forecast, a measured weather record, or a view like Knots or Surf. Type / for shortcuts, or tap ? to learn the forecast grid.";
  return null;
}

export function localAppCard(raw,today) {
  if(typeof raw!=="string")return null;
  const q=normalized(raw).replace(instruction,"");
  if(helpRequest.test(q))return null;
  // A whole-phrase match avoids executing an action merely because its name
  // appears in a question, quote, or a request containing another constraint.
  const entries=[
    ["home",/^(?:go |take me |bring me |return )?(?:back )?(?:to )?(?:(?:the )?home(?: screen)?|the (?:main )?(?:weather|forecast)(?: screen| grid)?)$/i],
    ["knots",/^(?:(?:show|open|switch to|go to|launch|pull up)(?: me)?\s+)(?:the )?(?:knots?|knot library|knot mode)$/i],
    ["calendar",/^(?:show|open|view|switch to|go to)(?: me)? (?:the |my )?(?:calendar|upcoming events|event forecast)$/i],
    ["surf",/^(?:show|open|view|switch to|go to)(?: me)? (?:the )?(?:surf(?: mode| forecast| grid)?|waves)$/i],
    ["guide",/^(?:show|open|start|launch)(?: me)? (?:the )?(?:grid |weather |forecast )?(?:tutorial|guide|walkthrough)$/i],
    ["options",/^(?:show|open)(?: me)? (?:the )?forecast (?:options|settings)$/i],
    ["places",/^(?:show|open)(?: me)? (?:the |my )?(?:locations?|places|location picker|saved places)$/i],
    ["compare",/^(?:compare (?:past )?years|(?:open|show)(?: me)? (?:the )?(?:year comparison|past years))$/i],
    ["storms",/^(?:open|show)(?: me)? (?:the )?(?:storm changes|storm watch)$/i],
    ["daily",/^(?:show|use|switch to) (?:the )?daily (?:columns|grid|view)$/i],
    ["hourly",/^(?:show|use|switch to) (?:the )?hourly columns$/i],
    ["moreHistory",/^(?:show|use|switch to) (?:ten|10) days of (?:forecast )?history$/i],
    ["lessHistory",/^(?:show|use|switch to) (?:three|3) days of (?:forecast )?history$/i],
    ["dark",/^(?:switch to|change to|set|use|enable|turn on|put it in|make it) (?:the )?dark(?: mode| theme)?$/i],
    ["light",/^(?:switch to|change to|set|use|enable|turn on|put it in|make it) (?:the )?light(?: mode| theme)?$/i],
    ["celsius",/^(?:switch to|change to|set|use|show(?: temperatures)? in) (?:degrees )?(?:celsius|°c)$/i],
    ["fahrenheit",/^(?:switch to|change to|set|use|show(?: temperatures)? in) (?:degrees )?(?:fahrenheit|°f)$/i],
    ["fields",/^(?:show|use|switch to) (?:the )?(?:weather )?fields(?: view)?$/i],
    ["art",/^(?:show|use|switch to) (?:the )?(?:forecast )?(?:art|artwork)(?: view)?$/i],
    ["cells",/^(?:show|use|switch to) (?:the )?(?:forecast )?cells(?: view)?$/i],
    ["single",/^(?:show|use|switch to) (?:the )?(?:single|one) (?:row|line)(?: view)?$/i],
  ];
  const action=entries.find(([,rule])=>rule.test(q))?.[0];
  if(action)return {view:"app",path:action};
  const relative=/^(?:show|open)(?: me)? (?:the (?:forecast|weather) (?:for|on) )?(today|tomorrow|yesterday)$/i.exec(q);
  if(relative && today)return {view:"day",date:resolveWeatherDate(relative[1].toLowerCase(),today),metric:"all",source:"auto"};
  const place=/^(?:switch(?: (?:my |the )?location)? to|change (?:my |the )?location to|set (?:my |the )?location to|show(?: me)? (?:the )?(?:weather|forecast) (?:in|for))\s+(.+)$/i.exec(q)?.[1];
  const wave=/^(?:(?:give|show|open)(?: me)? (?:the )?)?(?:wave|surf|swell|offshore wave) forecast\s+(?:for|at|in|near)\s+(.+?)(?:\s+(today|tomorrow))?$/i.exec(q);
  const named=wave?.[1] ?? place;
  if(!named || !askLocationPrefix(named) || !/^[\p{L}\p{M} .'’,-]+$/u.test(named) ||
     /\b(?:and|then|mode|theme|settings|home screen|view|grid)\b/i.test(named) ||
     /^(?:here|there|near me|today|tomorrow|yesterday)$/i.test(named))return null;
  const location=named.replace(/\s+(d\.?c\.?)$/i,(_,suffix)=>", "+suffix.replaceAll(".","").toUpperCase()).replace(/,\s*,/g,",");
  if(wave && today) return {view:"marine",date:resolveWeatherDate(wave[2]?.toLowerCase() ?? "today",today),location,
    locationDate:wave[2]?.toLowerCase() ?? "today"};
  return place ? {view:"forecast",location} : null;
}
