import {expect,it,vi} from "vitest";
import {resolveLinkPlace} from "./home-weather-link-place.js";
const entry=(region,latitude,population,featureCode="PPLA2")=>{
  return {name:"Example City",region,latitude,longitude:-100,timezone:"UTC",population,featureCode};
};
const resolve = (rows,names=["Example City"])=>resolveLinkPlace({kind:"in",names},vi.fn(async()=>rows));
it("ranks a dominant unqualified city regardless of result order",async()=>{
  const namesake=entry("Other Region, Another Country",12,12000,"PPL");
  const major=entry("Main Region, Another Country",21,1400000);
  const unknownSmall=entry("Remote Region, Another Country",25,undefined,"PPL");
  const unrelated={ ...major,name:"Example City Heights",latitude:26,population:3000000 };
  expect(await resolve([namesake,unrelated,unknownSmall,major])).toMatchObject([{latitude:21}]);
});
it("keeps genuine uncertainty, respects explicit qualifiers, and does not fall back",async()=>{
  const first=entry("Alabama, United States",12,240000);
  const second=entry("California, United States",21,190000);
  expect(await resolve([first,second])).toHaveLength(2);
  expect(await resolve([first,second],["Example City","ca"])).toMatchObject([{latitude:21}]);
  expect(await resolve([first,second],["Example City","or"])).toEqual([]);
  expect(await resolve([first,{...second,population:undefined}])).toHaveLength(2);
});

it("does not let unknown local administrative seats veto an unmistakable large city",async()=>{
  const large=entry("Coastal Region, United States",32.7,1404452,"PPLA2");
  const localSeats=[entry("County A, United States",27.7,4368,"PPLA2"),entry("Department B, Elsewhere",10.4,18531,"PPLA2"),
    entry("Department C, Elsewhere",14.8,557,"PPLA2"),entry("Region D, Elsewhere",10.2,undefined,"PPLA2")];
  const hill=entry("Hills, Elsewhere",14.4,undefined,"MT");
  expect(await resolve([...localSeats,hill,large])).toMatchObject([{latitude:32.7}]);
  expect(await resolve([large,entry("An unknown capital",28,undefined,"PPLC")])).toHaveLength(2);
});

it("uses near-shore model coverage only if the place name is still tied",async()=>{
  const {resolveMarineLinkPlace}=await import("./home-weather-link-place.js");
  const inland=entry("Inland",12,1000);
  const coastal=entry("Coast",21,1200);
  const date="2026-12-19";
  const look=vi.fn(async(endpoint,params)=>endpoint==="searchPlaces" ? [inland,coastal] :
    {dates:params.latitude===21 ? {[date]:[[null,16,1.5]]} : {}});
  const matches=await resolveMarineLinkPlace({kind:"in",names:["Example City"]},look,new AbortController().signal,()=>date);
  expect(matches).toMatchObject([{latitude:21}]);
  expect(look).toHaveBeenCalledTimes(4);
  const broken=(endpoint,params)=>endpoint==="homeForecastContext" && params.latitude===12 ? Promise.reject(new Error()) : look(endpoint,params);
  expect(await resolveMarineLinkPlace({kind:"in",names:["Example City"]},broken,new AbortController().signal,()=>date)).toHaveLength(2);
});


it("uses a uniquely indexed beach before city geocoding",async()=>{
  const {resolveMarineLinkPlace}=await import("./home-weather-link-place.js");
  const beach={name:"La Jolla Shores Beach",latitude:32.87,longitude:-117.25,timezone:"America/Los_Angeles"};
  const read=vi.fn(async(endpoint,params)=>{
    expect(endpoint).toBe("homeSurfForecast");
    expect(params).toEqual({beachName:"La Jolla Shores"});
    return {beaches:[beach]};
  });
  const matches=await resolveMarineLinkPlace({kind:"in",names:["La Jolla Shores"]},read,new AbortController().signal,()=> "2026-12-21");
  expect(matches).toMatchObject([beach]);
  expect(read).toHaveBeenCalledTimes(1);
});


it("accepts a provider-qualified city only with a matching administrative region",async()=>{
  const {resolveLinkPlace}=await import("./home-weather-link-place.js");
  const washington={name:"Washington D.C.",region:"District of Columbia, United States",latitude:38.9,longitude:-77.04,timezone:"America/New_York"};
  const neighbor={...washington,name:"Washington Heights",latitude:38.8};
  const wrong={...washington,region:"Oregon, United States"};
  const read=async()=>[washington,neighbor,wrong];
  expect(await resolveLinkPlace({kind:"in",names:["Washington","DC"]},read)).toMatchObject([washington]);
});
