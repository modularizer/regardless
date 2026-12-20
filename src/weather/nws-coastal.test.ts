import {expect,it} from "vitest";
import {coastalAlerts,coastalPeriods} from "./nws-coastal.js";
it("preserves official coastal wind, seas and swell for the requested local day",()=>{
  const bulletin="140 PM PST Fri Dec 18 2026\n\n.TONIGHT...Seas 20 ft.\n.SAT...NW wind 5 to 10 kt. Seas 15 to 17 ft.\n  Wave Detail: W 17 ft at 17 seconds.\n.SAT NIGHT...Seas 14 ft.\n.SUN...Seas 18 ft.\n$$";
  const periods=coastalPeriods(bulletin,"2026-12-19");
  expect(periods.map(p=>p.period)).toEqual(["SAT","SAT NIGHT"]);
  expect(periods[0]?.forecast).toContain("W 17 ft at 17 seconds");
});
it("keeps coastal hazards separate and excludes irrelevant alerts",()=>{
  const make=(id:string,event:string,zone:string)=>({properties:{id,status:"Actual",event,affectedZones:[zone],
    starts:"2026-12-19T05:00Z",effective:"2026-12-19T05:00Z",ends:"2026-12-20T05:00Z",areaDesc:"Fixture shores"}});
  const alerts=coastalAlerts(JSON.stringify({features:[
    make("1","Hazardous Seas Warning","PZZ252"),
    make("2","High Surf Advisory","ORZ102"),
    make("3","Winter Storm Warning","ORZ102"),
    make("4","High Surf Advisory","CAZ006"),
  ]}),"2026-12-19",new Date("2026-12-19T12:00Z"));
  expect(alerts.map(a=>[a.kind,a.event])).toEqual([["marine","Hazardous Seas Warning"],["beach","High Surf Advisory"]]);
  expect(()=>coastalAlerts("{}", "2026-12-19",new Date())).toThrow();
});
