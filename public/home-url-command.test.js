import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { appActionIds } from "./home-ask-app-actions.js";
import { parseHomeUrlCommand, planHomeUrlCommand, urlOpenedActions } from "./home-url-command.js";
import { weatherSearchPagePath, parseWeatherLocationPath } from "./weather-path.js";
const context={today:"2026-12-21",selected:"2026-12-21"};
const params=values=>new URLSearchParams(values);
describe("GET links",()=>{
  it("counts snowfall from the last 365 days using the exact archive path",()=>{
    const request=parseHomeUrlCommand(params({q:"How many snow days in the past year?"}));
    expect(planHomeUrlCommand(request,context)).toMatchObject({card:{
      view:"search",path:"/stats/count/snow/gt/0/in/past/last-365-days",
    }});
  });
  it("opens navigation but prepares preference writes instead of running them",()=>{
    expect(planHomeUrlCommand(parseHomeUrlCommand(params({command:"knots"})),context)).toEqual({action:"knots",automatic:true});
    expect(planHomeUrlCommand(parseHomeUrlCommand(params({command:"celsius"})),context)).toEqual({action:"celsius",automatic:false});
  });
  it("does not treat arbitrary URL input as an executable command",()=>{
    expect(parseHomeUrlCommand(params({command:"delete-profile"}))).toHaveProperty("error");
    expect(parseHomeUrlCommand(params("q=one&q=two"))).toHaveProperty("error");
    expect(parseHomeUrlCommand(params("q=one&command=knots"))).toHaveProperty("error");
    expect(parseHomeUrlCommand(params({q:"line\nnext"}))).toHaveProperty("error");
    const question="Could you interpret the patterns and suggest a plan?";
    expect(planHomeUrlCommand({question},context)).toEqual({question});
  });
  it("documents every shared command and the real snow count route",()=>{
    const doc=JSON.parse(readFileSync(new URL("./weather-links.json",import.meta.url),"utf8"));
    expect(doc.commands.open).toEqual(urlOpenedActions);
    expect([...doc.commands.open,...doc.commands.review].sort()).toEqual([...appActionIds].sort());
    const path=new URL(doc.examples[0].href,"https://example.test").pathname;
    expect(weatherSearchPagePath.test(parseWeatherLocationPath(path).path)).toBe(true);
  });
});
