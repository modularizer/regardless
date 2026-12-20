import { describe, it, expect, vi } from "vitest";
import { Database } from "../storage/database.js";
import { saveProviderResponse } from "../weather/provider-archive.js";
import { extractOpenMeteo } from "./structured-open-meteo.js";
import { backfillStructuredArchive } from "./structured-backfill.js";

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe("structured weather archive",() => {
  it("separates historical lead and model, leaves the issue timestamp unknown, and keeps null gaps",()=>{
    const url=new URL("https://previous-runs-api.open-meteo.com/v1/forecast?latitude=41&longitude=-81&timezone=GMT&models=gfs_seamless,ecmwf_ifs");
    const facts=extractOpenMeteo(url,{hourly:{time:["2025-06-01T12:00","2025-06-01T13:00"],
      temperature_2m_previous_day2_gfs_seamless:[17,null],temperature_2m_previous_day2_ecmwf_ifs:[18,19]},
      hourly_units:{temperature_2m_previous_day2_gfs_seamless:"°C"}});
    expect(facts).toHaveLength(3);
    expect(facts?.[0]).toMatchObject({subject:"point:41,-81",metric:"temperature_2m",value:17,unit:"°C",issuedAt:null,
      validTime:"2025-06-01T12:00",timezone:"GMT",model:"gfs_seamless",leadDays:2});
  });
  it.skipIf(!dbUrl)("indexes existing receipts without network, preserves receipt history, and reruns idempotently",async()=>{
    const db=new Database(dbUrl!);
    const lat=(20+Math.random()).toFixed(8), subject="point:"+Number(lat)+",-81";
    const forecast = new URL("https://api.open-meteo.com/v1/forecast?latitude="+lat+"&longitude=-81&timezone=America%2FNew_York");
    const body = new TextEncoder().encode(JSON.stringify({hourly:{time:["2025-06-01T12:00"],temperature_2m:[17]},
      hourly_units:{temperature_2m:"°C"}}));
    const stamps=["2025-06-01T09:00:00Z","2025-06-01T10:00:00Z"];
    vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("Backfill may not fetch");}));
    try {
      const receipts=await Promise.all(stamps.map(retrievedAt=>saveProviderResponse(db,forecast,{
        body,retrievedAt,status:200,contentType:"application/json",
      })));
      const station = "K"+crypto.randomUUID().slice(0,6).toUpperCase();
      await saveProviderResponse(db,new URL("https://api.weather.gov/stations/"+station+"/observations"),{
        body:new TextEncoder().encode(JSON.stringify({features:[{properties:{timestamp:"2025-06-01T10:00:00Z",
          temperature:{value:19,unitCode:"wmoUnit:degC"}}}]})),
        retrievedAt:stamps[0]!,status:200,contentType:"application/json",
      });
      await saveProviderResponse(db,new URL("https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?tz=Etc%2FUTC&station="+station),{
        body:new TextEncoder().encode("station,valid,tmpc,sknt,p01i\n"+station+",2025-06-01 10:53,20,0,T\n"),
        retrievedAt:stamps[0]!,status:200,contentType:"text/csv",
      });
      await backfillStructuredArchive(db,128);
      await backfillStructuredArchive(db,128);
      const row=await db.pool.query("SELECT kind,valid_at,issued_at,numeric_value FROM weather_archive_values WHERE subject=$1",[subject]);
      expect(row.rows).toEqual([{kind:"forecast",valid_at:null,issued_at:null,numeric_value:17}]);
      const view=await db.pool.query("SELECT id FROM weather_structured_archive_receipts WHERE id=ANY($1::uuid[])",[receipts.map(r=>r.id)]);
      expect(view.rowCount).toBe(2);
      const obs=await db.pool.query("SELECT kind,valid_at,numeric_value FROM weather_archive_values WHERE subject=$1 AND metric='temperature'",[station]);
      expect(obs.rows).toEqual([{kind:"observed",valid_at:new Date(stamps[1]!),numeric_value:19}]);
      const asos=await db.pool.query("SELECT valid_at,text_value FROM weather_archive_values WHERE subject=$1 AND metric='p01i'",[station]);
      expect(asos.rows).toEqual([{valid_at:new Date("2025-06-01T10:53Z"),text_value:"T"}]);
      expect(fetch).not.toHaveBeenCalled();
    } finally { await db.close(); vi.unstubAllGlobals(); }
  },20_000);
});
