import { afterEach, expect, it, vi } from "vitest";
import { checkedWeatherSql, runArchiveSql } from "./archive-sql.js";
import { saveWeatherDays } from "./daily-weather-index.js";

it("lets ordinary PostgreSQL SELECT expressions through without granting access to app tables or system functions",()=>{
  expect(checkedWeatherSql("WITH q AS (SELECT date,high_c FROM weather_daily) SELECT extract(month FROM date) AS m, avg(high_c) AS h FROM q GROUP BY 1 ORDER BY 1")).toContain("weather_daily");
  expect(checkedWeatherSql("SELECT date, avg(high_c) OVER (ORDER BY date) AS smooth FROM weather_daily")).toMatch(/\bover\b/i);
  for(const bad of [
    "select high_c from weather_daily; select 1",
    "select * from public.weather_day_readings",
    "select * from pg_catalog.pg_user",
    "WITH outerq AS (WITH hidden AS (SELECT 1) SELECT * FROM hidden) SELECT * FROM hidden",
    "with x as (delete from weather_daily returning *) select * from x",
    "select pg_read_file('internal')",
    "select set_config('role','none',false)",
    "select 'public.weather_day_readings'::regclass",
    "select 1 operator(public.+) 2",
    "select * from weather_daily for update",
    "select high_c into x from weather_daily",
  ])expect(()=>checkedWeatherSql(bad),bad).toThrow();
});

const db=process.env.RASTER_TEST_DATABASE_URL;
afterEach(()=>vi.unstubAllEnvs());
it.skipIf(!db)("runs a user-authored grouped query against one place in real PostgreSQL",async()=>{
  vi.stubEnv("DATABASE_URL",db);
  const place={latitude:44,longitude:-121,timezone:"UTC"};
  await saveWeatherDays(place,"station:temperature:high:v1","2024-01-01","2025-12-31",null,[
    {date:"2024-01-01",high:10},{date:"2025-01-01",high:14},{date:"2025-02-01",high:20},
  ]);
  await saveWeatherDays(place,"station:temperature:low:v1","2024-01-01","2025-12-31",null,[
    {date:"2024-01-01",low:0},{date:"2025-01-01",low:4},
  ]);
  await saveWeatherDays({...place,latitude:50},"station:temperature:high:v1","2024-01-01","2025-12-31",null,[{date:"2024-01-01",high:90}]);
  const query="SELECT extract(month FROM date)::int AS month, avg(high_c) AS high, avg(low_c) AS low FROM weather_daily GROUP BY 1 ORDER BY 1";
  const result=await runArchiveSql(place,query,"2024-01-01","2025-12-31");
  expect(result.columns).toEqual(["month","high","low"]);
  expect(result.rows).toEqual([[1,12,2],[2,20,null]]);
  expect(result.truncated).toBe(false);
},10000);
