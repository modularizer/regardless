import {describe,expect,it} from "vitest";
import {askSlashCommand,askSlashCommands,slashMatches} from "./home-ask-slash.js";
import {automaticAskCard} from "./home-ask-intent.js";
describe("Ask slash catalog",()=>{
  it("shows the complete catalog for a lone slash and filters command prefixes",()=>{
    expect(slashMatches("/")).toEqual(askSlashCommands);
    expect(slashMatches("/con")?.map(it=>it.name)).toEqual(["connect"]);
    expect(slashMatches("/not-a-command")).toEqual([]);
    expect(slashMatches("/today/hourly")).toBeNull();
    expect(slashMatches("weather /today")).toBeNull();
  });
  it("recognizes an optional name only for connect and leaves exact paths to weather parsing",()=>{
    expect(askSlashCommand("/CONNECT weather-assistant")).toMatchObject({action:"connect",argument:"weather-assistant"});
    expect(askSlashCommand("/connect https://example.com")).toBeNull();
    expect(askSlashCommand("/clear extra")).toBeNull();
    expect(askSlashCommand("/stats/sum/snow/in/past/last-year")).toBeNull();
  });
  it("every weather shortcut and example resolves without a model",()=>{
    for(const entry of askSlashCommands){
      const sample=entry.path??entry.example;
      if(sample)expect(automaticAskCard(sample,{today:"2026-12-18"},{firstQuestion:true,exact:true}),entry.name).toBeTruthy();
    }
  });
});

it("offers /access in autocomplete and handles it without a model",()=>{
 expect(askSlashCommand("/access")).toMatchObject({action:"access"});
 expect(slashMatches("/ac")?.map(command=>command.name)).toContain("access");
});
