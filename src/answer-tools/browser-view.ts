import { BoardError } from "./board-display.js";
import { validDay } from "../weather/model.js";
export const browserViewTool = {
  name:"show_weather_in_tab",
  description:"Show a normal weather view in the explicitly paired Regardless browser tab. This cannot read or write browser data. Use a public named place or omit location. Report only that the view was sent, not that the browser rendered it.",
  inputSchema:{
    type:"object",additionalProperties:false,required:["view"],
    properties:{
      view:{type:"string",enum:["forecast","day","history","marine","sky"]},
      date:{type:"string",description:"YYYY-MM-DD; required except for forecast"},
      location:{type:"string",description:"Public place name, such as Bend, Oregon. No address, coordinates, URL, or private place."},
      event:{type:"string",enum:["sunrise","sunset","first-light","last-light","moonrise","moonset","night-sky"]},
    },
  },
} as const;
export type BrowserView = {view:(typeof browserViewTool.inputSchema.properties.view.enum)[number]; date?:string; location?:string; event?:string};
export function parseBrowserView(raw:unknown):BrowserView {
  const invalid=()=>new BoardError("Choose a supported weather view, date and optional public place.",400);
  if (!raw || typeof raw!=="object" || Array.isArray(raw)) throw invalid();
  const data=Object.fromEntries(Object.entries(raw));
  if(Object.keys(data).some(k=>!["view","date","location","event"].includes(k))) throw invalid();
  const view=browserViewTool.inputSchema.properties.view.enum.find(value=>value===data.view);
  if(!view) throw invalid();
  const location=typeof data.location==="string" ? data.location.trim() : undefined;
  if(data.location!==undefined && (!location || location.length>96 || !/^[\p{L}\p{M}][\p{L}\p{M} .,'’-]+$/u.test(location) ||
    /\b(?:my|our|home|private|address)\b/i.test(location))) throw invalid();
  if(view==="forecast") {
    if(data.date!==undefined || data.event!==undefined) throw invalid();
    return {view,...(location ? {location} : {})};
  }
  const date=data.date;
  if(typeof date!=="string" || !validDay(date) || date<"1940-01-01" || date>"2100-12-31") throw invalid();
  const event=browserViewTool.inputSchema.properties.event.enum.find(value=>value===data.event);
  if(view==="sky" ? !event : data.event!==undefined) throw invalid();
  return {view,date,...(location ? {location} : {}),...(event ? {event} : {})};
}
