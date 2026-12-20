import { describe,expect,it } from "vitest";
import { nearestFromCatalog,nearestPublicBeach,parseBeachCatalog } from "./nearest-beach.js";
describe("Nearest coastal beach",()=>{
  it("finds a beach on the Oregon coast from inland Bend, without selecting Alsea River",async()=>{
    const got=await nearestPublicBeach({latitude:44.0582,longitude:-121.3153});
    expect(got).toMatchObject({state:"OR",timezone:"America/Los_Angeles"});
    expect(got?.name).not.toMatch(/Alsea River/i);
    expect(got?.distanceKm).toBeGreaterThan(210);
    expect(got?.distanceKm).toBeLessThan(240);
    expect(got?.id).toBe("OR588191");
  });
  it("uses distance to the beach segment, not its representative midpoint or endpoints",()=>{
    const data=parseBeachCatalog("CA\t1\tNorth Beach\t34\t-118.1\t34.15\t-118.1\nCA\t2\tOther Beach\t34.07\t-118.05\t34.07\t-118.04");
    expect(nearestFromCatalog({latitude:34.075,longitude:-118.09},data)).toMatchObject({id:"1",latitude:34.075});
  });
  it("returns a local beach from La Jolla and doesn't suggest a remote country",async()=>{
    expect(await nearestPublicBeach({latitude:32.857,longitude:-117.257})).toMatchObject({id:"CA876094",name:"La Jolla Shores Beach"});
    expect(await nearestPublicBeach({latitude:48.8566,longitude:2.3522})).toBeNull();
  });
});
