import { expect,it } from "vitest";
import { savedWeatherWording } from "./home-ask-wording.js";
import { anchorAskToReference, askReferenceDate, automaticAskCard, localAskCard, validateAskCard } from "./home-ask-intent.js";

const today="2026-12-18", scope="weather-pick";
const memory=()=>{const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};};
it("remembers a validated, context-free search for the same profile and location and can forget it",()=>{
 const storage=memory(), words=savedWeatherWording("a",storage);
 const card={view:"search",path:"/rain/gte/1/in/past"};
 const id=words.learn("Find a properly drenching day",card,null,{today,scope});
 expect(id).toBeTruthy();
 expect(savedWeatherWording("a",storage).match("Find a properly drenching day!",{today,scope})).toEqual({card,id});
 expect(savedWeatherWording("b",storage).match("Find a properly drenching day",{today,scope})).toBeNull();
 expect(words.match("Find a properly drenching day",{today,scope:"another"})).toBeNull();
 expect(words.learn("What about over an inch?",card,null,{today,scope})).toBeNull();
 expect(words.learn("Find a properly drenching day last month",{view:"search",path:"/rain/gte/1/in/past/from/2026-11-01/to/2026-11-30"},null,{today,scope})).toBeNull();
 expect(words.forget(id)).toBe(true);
 expect(words.match("Find a properly drenching day",{today,scope})).toBeNull();
});
it("uses checked edits without guessing meaning or binding relative dates",()=>{
 const words=savedWeatherWording("a",memory());
 const snow={view:"search",path:"/last-snow"};
 expect(words.learn("when did it last snwo and how much",snow,"when did it last snow and how much",{today,scope})).toBeTruthy();
 expect(words.match("when did it last snwo and how much fell?",{today,scope})?.card).toEqual(snow);
 expect(words.learn("please when did it last snow",snow,"when did it last snow",{today,scope})).toBeTruthy();
 expect(words.match("please when was the last snowfall?",{today,scope})?.card).toEqual(snow);
 const expected=localAskCard("plot wind tomorrow",{today});
 expect(words.learn("please plot wind tomorrow",expected,"plot wind tomorrow",{today,scope})).toBeTruthy();
 expect(words.match("please plot wind tomorrow",{today:"2026-12-19",scope})?.card.date).toBe("2026-12-20");
 expect(words.learn("my offbeat wet question",snow,"when did we last get over an inch of rain",{today,scope})).toBeNull();
});
it("anchors the next weather search to the conversational reference date without running a live forecast",()=>{
 const reference=askReferenceDate("pretend it is jan 7th 2024",today);
 const card=localAskCard("when was the last day it was over 80 degrees",{today:reference.date});
 expect(reference).toEqual({date:"2024-01-07"});
 expect(validateAskCard(anchorAskToReference(card,reference.date),today))
  .toEqual({view:"search",path:"/high/gt/80/f/past/to/2024-01-06"});
 expect(anchorAskToReference({view:"search",path:"/rain/gt/1/in/latest"},reference.date)).toBeNull();
 expect(askReferenceDate("stop pretending",today)).toEqual({date:null});
});


it("defaults ordinary follow-ups to context-aware interpretation, without blocking exact queries", () => {
  const context = {today};
  expect(automaticAskCard("Weather tomorrow",context,{firstQuestion:true})).toMatchObject({view:"day",date:"2026-12-19"});
  expect(automaticAskCard("Weather tomorrow",context,{firstQuestion:false})).toBeNull();
  expect(automaticAskCard("/rain/gte/1/in/past",context,{firstQuestion:false}))
    .toEqual({view:"search",path:"/rain/gte/1/in/past"});
  expect(automaticAskCard("when was the last day it was over 80 degrees",{today:"2024-01-07"},
    {firstQuestion:false,explicitReferenceOnly:true})).toBeNull();
});

it("cleans whole-word profanity and never changes the weather path or partial place names", async()=>{
 const {cleanAskLanguage}=await import("./home-ask-language.js");
 expect(cleanAskLanguage("When the fucking weather clears in Scunthorpe, damn!")).toBe("When the weather clears in Scunthorpe,!");
 expect(cleanAskLanguage("wtf search the web for f**king thunder")).toBe("search the web for thunder");
});

it("routes natural-language extrema follow-ups to the model while preserving exact paths", () => {
  const followup={firstQuestion:false};
  expect(automaticAskCard("What was the hottest day last week?",{today:"2024-01-07"},followup)).toBeNull();
  expect(automaticAskCard("/stats/max/high/f/past/from/2023-12-25/to/2023-12-31",{today:"2024-01-07"},followup))
    .toEqual({view:"search",path:"/stats/max/high/f/past/from/2023-12-25/to/2023-12-31"});
  expect(automaticAskCard("What was the hottest day?",{today:"2024-01-07"},followup)).toBeNull();
});

it("routes grouped or compound natural requests to the selected model, even when local parsing could guess",()=>{
  for(const question of ["now plot the days and snowfall per winter for the past 10 years",
    "How many snow days did we have winter of 24-25? And how much total snow?",
    "When was the last time it snowed followed by sunshine?", "How many wet days did we have last winter?"]){
    expect(automaticAskCard(question,{today:"2026-12-18"},{firstQuestion:true})).toBeNull();
    expect(automaticAskCard(question,{today:"2026-12-18"},{firstQuestion:false})).toBeNull();
  }
  expect(automaticAskCard("/stats/snow/days-by-winter/in/past/last-50-winters",{today:"2026-12-18"},{firstQuestion:false}))
    .toMatchObject({view:"search"});
});

it("recognizes the unqualified most-recent snowfall request without requiring a model", () => {
  for (const question of [
    "When was the last time we got snow",
    "When was the last day we received snowfall?",
    "When did we last see snow?",
    "When was the last time it snowed?"
  ]) {
    expect(automaticAskCard(question, {today}, {firstQuestion:true}))
      .toEqual({view:"search",path:"/last-snow"});
  }
  for(const question of [
    "When was the last time we got snow and then sunshine?",
    "When was the last time we got snow in July?",
    "When was the last time we got snow in three consecutive days?"
  ]) {
    expect(automaticAskCard(question, {today}, {firstQuestion:true})).toBeNull();
  }
});
