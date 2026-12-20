import { describe, expect, it } from "vitest";
import { readSurfScope,summarizeSurf,surfAirRows,surfTideRows } from "./surf.js";
import { parseSurfQuality } from "./surf-quality.js";
import type { SurfBatch,SurfRow } from "./surf-store.js";
const batch=(rows:SurfRow[]):SurfBatch=>({site:{key:"fixture",latitude:32.85,longitude:-117.28,stationName:"Local harbor"},id:"1",retrievedAt:"2026-12-18",expiresAt:"2026-12-19",rows});
describe("Surf forecast normalization",()=>{
  it("keeps the period of the peak wave and station tides on the correct local day",()=>{
    const marine=batch([{validAt:"2026-12-19T04:00Z",waveHeightM:3,wavePeriodS:12,seaLevelMslM:.4},
      {validAt:"2026-12-19T05:00Z",waveHeightM:2,wavePeriodS:17,seaLevelMslM:.6}]);
    const tide=batch(surfTideRows({predictions:[{t:"2026-12-19 03:13",v:"-0.75",type:"L"},{t:"2026-12-19 05:45",v:"1.82",type:"H"}]}));
    const [first,second]=summarizeSurf({days:["2026-12-18","2026-12-19"],zone:"America/Los_Angeles",marine,tide});
    expect(first).toMatchObject({waveHeightM:3,wavePeriodS:12,seaLevelMslM:.5,tideLowM:-.75,tideHighM:1.82,tideStation:"Local harbor",waveHours:2});
    expect(second).toMatchObject({waveHeightM:null,tideHighM:null});
  });
  it("doesn't accept unrecognized units or invalid coordinates",()=>{
    expect(readSurfScope({latitude:"32.8555",longitude:"-117.2576",timezone:"America/Los_Angeles"})).toMatchObject({latitude:32.855,longitude:-117.258});
    expect(readSurfScope({latitude:"32.8",longitude:"-117.3",timezone:"Los Angeles"})).toBeNull();
    expect(surfAirRows({utc_offset_seconds:0,hourly:{time:["2026-12-19T15:00"],temperature_2m:[19],wind_speed_10m:[5]},
      hourly_units:{temperature_2m:"°C",wind_speed_10m:"km/h"}})).toEqual([{validAt:"2026-12-19T15:00:00.000Z",airTemperatureC:19}]);
  });
  it("retains dated coastal clarity and bacteria samples separately from non-detections and freshwater",()=>{
    const head="MonitoringLocationIdentifier,ActivityStartDate,ActivityMediaSubdivisionName,CharacteristicName,ResultMeasureValue,ResultMeasure/MeasureUnitCode,ResultDetectionConditionText,ProviderName";
    const raw=[head,"S1,2026-12-13,Ocean,Turbidity,2.1,NTU,,WQX","S1,2026-12-13,Ocean,Enterococcus,,,Not Detected,WQX",
      "S2,2026-12-13,Fresh Water,Turbidity,6,NTU,,WQX"].join("\r\n");
    expect(parseSurfQuality(raw)).toMatchObject([{metric:"Turbidity",value:2.1,unit:"NTU"},{metric:"Enterococcus",value:null,qualifier:"Not Detected"}]);
  });
});
