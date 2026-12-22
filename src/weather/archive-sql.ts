import { measuredDailySnowSeries } from "./daily-weather-index.js";
import { record } from "./model.js";
import { parse, toSql } from "pgsql-ast-parser";
import { providerDatabase } from "./provider-archive.js";
import type { DailyPlace } from "./daily-weather-index.js";

export class ArchiveSqlError extends Error {}
const bad=(message:string):never=>{throw new ArchiveSqlError(message);};

// Expose virtual, already-scoped relations, not the application's database schema.
const tables=new Set(["weather_daily","weather_estimates"]);
const statements=new Set(["select","with","union","union all","intersect","intersect all","except","except all","values"]);
const nodes=new Set([...statements,"table","statement","call","ref","integer","numeric","string","boolean","null","binary","unary",
  "case","cast","extract","list","array","array-select","ternary","keyword","member","arrayIndex","default",
  "inner join","left join","right join","full join","cross join","JOIN","INNER JOIN","LEFT JOIN","RIGHT JOIN","FULL JOIN","CROSS JOIN"]);
const functions=new Set(("abs acos asin atan atan2 avg ceil ceiling coalesce concat count date_part date_trunc degrees dense_rank exp " +
  "first_value floor generate_series greatest lag last_value lead least length ln log lower lpad max min mod nullif ntile percentile_cont " +
  "percentile_disc power radians rank regexp_replace replace round row_number sign sin sqrt stddev stddev_pop stddev_samp substring sum " +
  "tan to_char trim trunc upper var_pop var_samp variance width_bucket").split(" "));
const types=new Set(["date","timestamp","timestamptz","timestamp without time zone","timestamp with time zone","interval","integer","int",
  "int2","int4","int8","smallint","bigint","float","float4","float8","real","double precision","numeric","decimal","text","varchar","boolean"]);
const safeOperators=new Set(("+ - * / % ^ = != <> > < >= <= AND OR NOT || LIKE ILIKE NOT LIKE NOT ILIKE IN NOT IN IS NULL IS NOT NULL " +
  "IS TRUE IS FALSE IS NOT TRUE IS NOT FALSE IS UNKNOWN IS NOT UNKNOWN BETWEEN NOT BETWEEN IS DISTINCT FROM IS NOT DISTINCT FROM").split(" ").filter(Boolean));
// Some PostgreSQL operators contain spaces and must be checked as whole tokens.
for(const op of ["NOT LIKE","NOT ILIKE","NOT IN","IS NULL","IS NOT NULL","IS TRUE","IS FALSE","IS NOT TRUE","IS NOT FALSE",
  "IS UNKNOWN","IS NOT UNKNOWN","NOT BETWEEN","IS DISTINCT FROM","IS NOT DISTINCT FROM"])safeOperators.add(op);
const nameOf=(value:unknown)=>typeof value==="string" ? value : value && typeof value==="object" && "name" in value ? String(value.name) : "";

function compileWeatherSql(input:unknown) {
  if(typeof input!=="string" || !input.trim() || input.length>12000)return bad("Supply one read-only SQL query.");
  let ast:ReturnType<typeof parse>;
  try{ast=parse(input);}catch{return bad("The SQL did not parse as a PostgreSQL query.");}
  const statement = ast[0];
  if(ast.length!==1 || !statement || !statements.has(statement.type))return bad("Use one SELECT or WITH … SELECT statement.");
  const sources=new Set<string>();
  const columns=new Set<string>();
  let allColumns=false;
  function check(value:unknown,accessible:ReadonlySet<string>) {
    if(!value || typeof value!=="object")return;
    const n=value as Record<string,unknown>;
    if(typeof n.type==="string" && !nodes.has(n.type))bad("This SQL construct isn’t allowed in archive queries.");
    for(const denied of ["schema","opSchema","catalog","into","for","locking","tablesample"])
      if(n[denied]!==undefined)bad("Only unqualified weather relations and read-only expressions are exposed.");
    if(n.type==="with"){
      const scoped=new Set(accessible);
      for(const value of Array.isArray(n.bind) ? n.bind : []){
        const binding = record(value);
        const name=nameOf(binding?.alias);
        if(!/^[a-z_][a-z0-9_]{0,62}$/i.test(name) || /^pg_/i.test(name) || scoped.has(name) || tables.has(name.toLowerCase()))
          bad("Choose a distinct weather-query CTE name.");
        if(!statements.has(String(record(binding.statement).type)))bad("CTEs must be read-only queries.");
        // A CTE can see earlier bindings, not aliases in another subquery.
        check(binding.statement,scoped);
        scoped.add(name);
      }
      check(n.in,scoped);
      return;
    }
    if(n.type==="table") {
      const name=nameOf(n.name);
      if(!accessible.has(name))bad("Use weather_daily or weather_estimates; other database relations are not exposed.");
      if(tables.has(name))sources.add(name);
    }
    if(n.type==="ref") {
      const name=nameOf(n.name);
      if(name==="*")allColumns=true;
      else columns.add(name);
    }
    if(n.type==="call" && !functions.has(nameOf(n.function)))
      bad("This SQL function is not exposed to archive queries.");
    if(n.type==="cast" && !types.has(nameOf(n.to)))
      bad("Use a standard numerical, text, boolean or date type.");
    if(n.type==="keyword" && typeof n.keyword==="string" &&
      !["current_date","current_timestamp","localtimestamp","localtime","current_time"].includes(n.keyword.toLowerCase()))
      bad("This SQL keyword is not exposed to archive queries.");
    if(typeof n.op==="string" && !safeOperators.has(n.op.toUpperCase()))
      bad("This SQL operator is not exposed to archive queries.");
    for(const child of Object.values(value))check(child,accessible);
  }
  check(statement,tables);
  try {return {statement:toSql.statement(statement),sources,columns,allColumns};}
  catch{return bad("This SQL syntax is not available in the archive query runner.");}
}

const PHYSICAL = ["high_c","low_c","snowfall_cm","rain_mm","precipitation_mm","wind_kmh","gust_kmh"] as const;
export function checkedWeatherSql(input:unknown):string {
  return compileWeatherSql(input).statement;
}
export const ARCHIVE_FIELDS=["high","low","snow","rain","precip","wind","gust"] as const;
export type ArchiveField=typeof ARCHIVE_FIELDS[number];
export function archiveSqlReads(input:unknown) {
  const {sources,columns,allColumns}=compileWeatherSql(input);
  const named=ARCHIVE_FIELDS.filter((_,index)=>columns.has(PHYSICAL[index]!));
  // Counting/asking for the dates of daily rows depends on all series.
  return {observed:sources.has("weather_daily") ? allColumns || !named.length ? [...ARCHIVE_FIELDS] : named : [],
    estimate:sources.has("weather_estimates") ? allColumns || !named.length ? [...ARCHIVE_FIELDS] : named : []};
}
const STATION_SERIES=["station:temperature:high:v1","station:temperature:low:v1",measuredDailySnowSeries,
  "station:precip:rain:v1","station:precip:precip:v1","station:wind:wind:v1","station:wind:gust:v1"];

// Preserve the archive's nearest-source-per-metric policy, independently for every date and metric.
const observations=PHYSICAL.map((field,i)=>`(array_agg(r.${field} ORDER BY (r.reading->>'distanceKm')::double precision NULLS LAST,r.ordinal)
  FILTER (WHERE r.series=$${4+i} AND r.${field} IS NOT NULL))[1] AS ${field}`).join(",");
const estimates=PHYSICAL.map(field=>`max(r.${field}) AS ${field}`).join(",");
export async function runArchiveSql(place:DailyPlace,sql:unknown,from:string,through:string,limit=96){
  const statement=checkedWeatherSql(sql);
  const values=[`${place.latitude}/${place.longitude}/${place.timezone}`,from,through,...STATION_SERIES,limit+1];
  const limitParam=values.length;
  const text=`WITH weather_daily AS MATERIALIZED (
    SELECT r.date,${observations}
    FROM public.weather_day_readings r
    WHERE r.place_key=$1 AND r.date BETWEEN $2::date AND $3::date
      AND r.series IN (${STATION_SERIES.map((_,i)=>"$"+(i+4)).join(",")})
      AND r.reading->>'reportKind' IS DISTINCT FROM 'storm'
    GROUP BY r.date
  ), weather_estimates AS MATERIALIZED (
    SELECT r.date,${estimates}
    FROM public.weather_day_readings r
    WHERE r.place_key=$1 AND r.date BETWEEN $2::date AND $3::date AND r.series='estimate:era5:v1'
    GROUP BY r.date
  )
  SELECT * FROM (${statement}) AS requested LIMIT $${limitParam}::int`;
  return providerDatabase().transaction(async client=>{
    await client.query("SET TRANSACTION READ ONLY");
    await client.query("SET LOCAL search_path TO pg_catalog");
    await client.query("SET LOCAL standard_conforming_strings TO on");
    await client.query("SET LOCAL statement_timeout TO '8s'");
    const data=await client.query({text,values,rowMode:"array"});
    if(data.fields.length>64)throw new ArchiveSqlError("Select at most 64 result columns.");
    const format=(v:unknown)=>v instanceof Date ? v.toISOString().slice(0,10) :
      typeof v==="string" ? v.slice(0,240) : typeof v==="number" || typeof v==="boolean" ? v : null;
    return {columns:data.fields.map(field=>field.name),rows:data.rows.slice(0,limit).map(row=>row.map(format)),
      truncated:data.rows.length>limit,scope:{from,through},sql:statement};
  });
}
