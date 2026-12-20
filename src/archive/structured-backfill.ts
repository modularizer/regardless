/** Postgres-to-Postgres backfill only. Never refetch or delete archived data. */
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { providerDatabase } from "../weather/provider-archive.js";
import type { DatabaseClient } from "../storage/database.js";
import { models } from "../weather/model.js";
import { extractOpenMeteo, type ArchiveFact } from "./structured-open-meteo.js";
import { extractNoaa } from "./structured-noaa.js";
import { extractIem } from "./structured-iem.js";

const parserVersion = 1;
type Saved = { archive_kind:"provider"|"forecast"; context_key:string; payload_hash:string; origin:string;
  body_text:string|null; body_gzip:Buffer|null; retrieved_at:Date };
type State = "indexed"|"empty"|"unsupported"|"failed";
const maxBytes=4_194_304;

function archivedURL(row:Saved): URL {
  if (row.archive_kind==="provider") return new URL(row.origin);
  const [coordinate, source] = row.context_key.split("/").slice(-2);
  if (source==="weather-gov") return new URL("https://api.weather.gov/gridpoints/ARCHIVE/0,0/forecast/hourly");
  const [latitude,longitude]=coordinate?.split(",") ?? [];
  const url=new URL("https://api.open-meteo.com/v1/forecast");
  if (latitude && longitude) {
    url.searchParams.set("latitude",latitude);
    url.searchParams.set("longitude",longitude);
  }
  // Legacy Open-Meteo collection used GMT; match provider model suffixes against the app catalog.
  url.searchParams.set("timezone","GMT");
  url.searchParams.set("models",models.map(([model])=>model).join(","));
  return url;
}

function toSQL(fact:ArchiveFact,ordinal:number) {
  const ts=fact.validTime;
  const absolute=/T.*(?:Z|[+-]\d\d:\d\d)$/.test(ts) ? ts :
    /T/.test(ts) && /^(?:UTC|GMT|Etc\/UTC|Etc\/GMT)$/i.test(fact.timezone ?? "") ? ts+"Z" : null;
  return {
    ordinal,kind:fact.kind,subject:fact.subject,metric:fact.metric,unit:fact.unit,
    numeric_value:typeof fact.value==="number" ? fact.value : null,
    text_value:typeof fact.value==="string" ? fact.value : null,
    boolean_value:typeof fact.value==="boolean" ? fact.value : null,
    valid_time_text:ts,valid_day:ts.slice(0,10),valid_at:absolute,timezone:fact.timezone,
    issued_at:fact.issuedAt,model:fact.model,lead_days:fact.leadDays,grain:fact.grain,
  };
}

async function store(client:DatabaseClient,row:Saved,provider:string,state:State,facts:ArchiveFact[]) {
  const key = [row.archive_kind,row.context_key,row.payload_hash,parserVersion];
  await client.query("BEGIN");
  try {
    const batch=await client.query(`INSERT INTO weather_archive_index_batches
      (archive_kind,context_key,payload_hash,parser_version,provider,state,value_count)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING state`,
      [...key,provider,state,facts.length]);
    if (batch.rowCount) for(let i=0;i<facts.length;i+=1000) {
      await client.query(`INSERT INTO weather_archive_values
        SELECT $1,$2,$3,$4, v.* FROM jsonb_to_recordset($5::jsonb) AS v(ordinal integer,kind text,subject text,metric text,unit text,
          numeric_value double precision,text_value text,boolean_value boolean,valid_time_text text,valid_day date,valid_at timestamptz,
          timezone text,issued_at timestamptz,model text,lead_days smallint,grain text)`,
        [...key,JSON.stringify(facts.slice(i,i+1000).map((f,j)=>toSQL(f,i+j)))]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  }
}

async function next(client:DatabaseClient):Promise<Saved|undefined> {
  const { rows }=await client.query<Saved>(`
    WITH p AS (
      SELECT 'provider'::text AS archive_kind, r.request_key AS context_key,r.payload_sha256 AS payload_hash,
        r.provider_url AS origin,NULL::text AS body_text,b.bytes_gzip AS body_gzip,r.retrieved_at
      FROM provider_response_receipts r JOIN provider_response_payloads b ON b.sha256=r.payload_sha256
      WHERE NOT EXISTS (SELECT 1 FROM weather_archive_index_batches x WHERE x.archive_kind='provider'
        AND x.context_key=r.request_key AND x.payload_hash=r.payload_sha256 AND x.parser_version=$1)
      ORDER BY r.retrieved_at DESC LIMIT 1
    ), f AS (
      SELECT 'forecast'::text AS archive_kind,f.owner_id||'/'||f.location_key||'/'||f.source_id AS context_key,
        f.source_sha256 AS payload_hash,f.source_id AS origin,b.raw_payload AS body_text,b.raw_payload_gzip AS body_gzip,f.retrieved_at
      FROM forecast_captures f JOIN forecast_capture_payloads b USING (source_sha256)
      WHERE NOT EXISTS (SELECT 1 FROM weather_archive_index_batches x WHERE x.archive_kind='forecast'
        AND x.context_key=f.owner_id||'/'||f.location_key||'/'||f.source_id AND x.payload_hash=f.source_sha256 AND x.parser_version=$1)
      ORDER BY f.retrieved_at DESC LIMIT 1
    ) SELECT * FROM (SELECT * FROM p UNION ALL SELECT * FROM f) jobs ORDER BY retrieved_at DESC LIMIT 1`,[parserVersion]);
  return rows[0];
}

/** One bounded batch, safe to resume after restart; unknown source types are counted, never called complete. */
export async function backfillStructuredArchive(db=providerDatabase(),limit=16) {
  const client=await db.pool.connect();
  let locked=false,broken=false,processed=0;
  const onError=()=>{broken=true;};
  client.on("error",onError);
  try {
    const lock=await client.query<{mine:boolean}>("SELECT pg_try_advisory_lock(1819141,2179983) AS mine");
    locked=lock.rows[0]?.mine===true;
    if(!locked) return 0;
    for(;processed<limit;processed++) {
      const row=await next(client);
      if(!row) break;
      let facts:ArchiveFact[]|null=null,state:State="unsupported",source="unknown";
      try {
        const url=archivedURL(row);
        source=url.hostname;
        const bytes=row.body_text===null && row.body_gzip ? gunzipSync(row.body_gzip,{maxOutputLength:maxBytes}) : Buffer.from(row.body_text ?? "");
        if (bytes.length>maxBytes || createHash("sha256").update(bytes).digest("hex")!==row.payload_hash)
          throw new Error("Archive payload integrity check failed");
        const decoded=bytes.toString("utf8");
        if (/^\s*[\[{]/.test(decoded)) {
          const data:unknown=JSON.parse(decoded);
          facts=extractOpenMeteo(url,data) ?? extractNoaa(url,data);
        } else facts=extractIem(url,decoded);
        if(row.archive_kind==="forecast" && row.origin==="weather-gov" && facts) {
          const coordinate=row.context_key.split("/").at(-2);
          facts=facts.map(fact=>({...fact,subject:"point:"+coordinate}));
        }
        if (facts?.some(fact=>Object.values(fact).some(value=>typeof value === "string" && value.includes("\0"))))
          throw new Error("Archive contains invalid text characters");
        state=facts===null ? "unsupported" : facts.length ? "indexed" : "empty";
      } catch { state="failed"; facts=null; }
      await store(client,row,source,state,facts ?? []);
    }
    return processed;
  } finally {
    if(locked) try { await client.query("SELECT pg_advisory_unlock(1819141,2179983)"); }
    catch { broken=true; }
    client.off("error",onError);
    client.release(broken);
  }
}

export function startStructuredArchiveBackfill() {
  if (!process.env.DATABASE_URL || process.env.REGARDLESS_STRUCTURED_BACKFILL==="0") return;
  let reported=false, requested=false, running=false, queued=false;
  const schedule=(delay:number)=>{
    if (queued) return;
    queued=true;
    setTimeout(()=>{queued=false;void run();},delay).unref();
  };
  const request=()=>{requested=true;if(!running) schedule(1500);};
  const run=async()=>{
    running=true; requested=false;
    try {
      const count=await backfillStructuredArchive();
      reported=false;
      if(count || requested) schedule(1500);
    } catch {
      if(!reported) console.warn("Structured weather archive backfill paused; will retry.");
      reported=true;
      schedule(60_000);
    } finally { running=false; }
  };
  async function listen() {
    try {
      const client=await providerDatabase().pool.connect();
      let released=false;
      const reconnect=()=>{
        if(released) return;
        released=true;
        client.off("notification",request);
        client.off("error",reconnect);
        client.release(true);
        setTimeout(()=>void listen(),60_000).unref();
      };
      client.on("error",reconnect);
      client.on("notification",request);
      try { await client.query("LISTEN regardless_weather_archive_saved"); }
      catch { reconnect(); return; }
      // Subscribe before inspecting the backlog so a committed receipt cannot
      // slip between the final read and registering for a future notification.
      request();
    } catch { setTimeout(()=>void listen(),60_000).unref(); }
  }
  setTimeout(()=>void listen(),12_000).unref();
}
