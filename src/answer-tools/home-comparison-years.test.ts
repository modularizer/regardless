import { expect,it,vi } from "vitest";
import { homeWeatherAnniversaries } from "./home-weather.js";
import { getSource } from "../weather/upstream.js";
vi.mock("../weather/upstream.js",async original=>({
  ...await original<typeof import("../weather/upstream.js")>(),getSource:vi.fn(),
}));

it("queries only the selected years and preserves gaps in those rows",async()=>{
 const place={latitude:44,longitude:-121,timezone:"America/Los_Angeles",date:"2026-12-14",
    start:"2026-12-13",columns:"3",years:"2001,2002,2007,2019"};
 const now=new Date("2026-12-18T01:00:00Z");
 vi.mocked(getSource).mockResolvedValue({
    body:JSON.stringify([{daily:{time:["2007-12-14"],temperature_2m_max:[10],weather_code:[0]}}]),
    retrievedAt:now.toISOString(),expires:0,
 });
 const result=await homeWeatherAnniversaries(place,now);
 expect(vi.mocked(getSource).mock.calls[0]?.[0].searchParams.get("start_date"))
   .toBe("2019-12-13,2007-12-13,2002-12-13,2001-12-13");
 if(!("rows" in result) || !result.rows)throw Error("Missing comparison rows");
 expect(result.rows.map(row=>row.year)).toEqual([2019,2007,2002,2001]);
 expect(result.rows[1]?.cells[1]).toMatchObject({date:"2007-12-14",weather:{high:10}});
 expect(result.rows[0]?.cells[1]).toMatchObject({date:"2019-12-14",weather:null});
 await expect(homeWeatherAnniversaries({...place,years:"2026"},now)).rejects.toThrow("earlier years");
 expect(getSource).toHaveBeenCalledTimes(1);
});
