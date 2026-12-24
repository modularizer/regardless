import {afterEach,expect,it,vi} from "vitest";
import {bindWeatherLocation,detectedWeatherName,initialWeatherPlace,rememberNearbyWeatherPlace,rememberWeatherPlace} from "./local-weather-location.js";
function browser(search=""){
  const storage=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),clear:()=>map.clear()};};
  const view={location:{search},sessionStorage:storage(),localStorage:storage()};
  vi.stubGlobal("window",view);
  return view;
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it("remembers a rounded nearby location across tabs without persisting later named visits as here",()=>{
  const tab=browser();
  const near={name:"Near me",latitude:12.345678,longitude:-117.324567,timezone:"America/Los_Angeles"};
  rememberNearbyWeatherPlace(near);
  expect(initialWeatherPlace()).toMatchObject({name:"Near me",latitude:12.35,longitude:-117.32});
  rememberWeatherPlace({name:"Paris",latitude:48.8566,longitude:2.3522,timezone:"Europe/Paris"});
  expect(initialWeatherPlace()?.name).toBe("Paris");
  tab.sessionStorage.clear();
  expect(initialWeatherPlace()?.name).toBe("Near me");
  expect(initialWeatherPlace({skipNearbyCache:true})).toBeNull();
});
it("expires the device fallback on schedule and never overwrites explicit coordinates",()=>{
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026,11,1));
  const tab=browser("?latitude=42&longitude=-74&timezone=America%2FNew_York");
  rememberNearbyWeatherPlace({name:"Near me",latitude:11.45,longitude:-123.2,timezone:"America/Los_Angeles"});
  tab.sessionStorage.clear();
  expect(initialWeatherPlace()).toMatchObject({latitude:42,longitude:-74});
  expect(initialWeatherPlace({rememberedOnly:true})).toMatchObject({latitude:11.45,longitude:-123.2});
  vi.setSystemTime(Date.UTC(2026,11,9));
  expect(initialWeatherPlace({rememberedOnly:true})).toBeNull();
  expect(tab.localStorage.getItem("regardless.weather.nearby.v1")).toBeNull();
});


it("keeps the resolved locality for the rounded device point", async () => {
  const tab=browser();
  const point={name:"Near me",latitude:44.0522,longitude:-121.3115,timezone:"America/Los_Angeles"};
  const name=await detectedWeatherName(point,Promise.resolve({locality:"Bend, OR"}));
  expect(name).toBe("Bend, OR");
  rememberNearbyWeatherPlace({...point,name});
  tab.sessionStorage.clear();
  expect(initialWeatherPlace()).toMatchObject({name:"Bend, OR",detected:true,latitude:44.05,longitude:-121.31});
  expect(await detectedWeatherName({...point,name:"My cabin"},Promise.resolve({locality:"Bend, OR"}))).toBeNull();
  expect(await detectedWeatherName(point,Promise.resolve({locality:""}))).toBeNull();
});

it("reports the unresolved device location as pending and releases the loading state on denial", async () => {
  const tab = browser();
  tab.isSecureContext = true;
  vi.stubGlobal("document", {});
  let rejectPosition;
  vi.stubGlobal("navigator", {
    permissions: { query: async () => ({state:"granted"}) },
    geolocation: {getCurrentPosition: (_resolve, reject) => {rejectPosition=reject;}},
  });
  const status = vi.fn(), select = vi.fn();
  bindWeatherLocation({allowAuto:true,retryPromptOnOpen:true,onSelect:select,onStatus:status});
  expect(status).toHaveBeenCalledWith("Finding weather near you…",{pending:true});
  await vi.waitFor(()=>expect(rejectPosition).toBeTypeOf("function"));
  rejectPosition({code:1});
  await vi.waitFor(()=>expect(status.mock.calls.length).toBe(2));
  expect(status.mock.calls[1][1]).toBeUndefined();
  expect(select).not.toHaveBeenCalled();
});
