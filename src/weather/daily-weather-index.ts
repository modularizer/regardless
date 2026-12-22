import { record } from "./model.js";
import { dailyWeatherDatabase } from "./daily-weather-database.js";
import { dailySqlUnavailable } from "./daily-weather-sql-port.js";

export type DailyPlace = { latitude: number; longitude: number; timezone: string };
type Dated = { date: string };
const key = (place: DailyPlace) => [place.latitude, place.longitude, place.timezone].join("/");
export const snowSearchSeries = "station:precip:snow:storm:v1";
export const measuredDailySnowSeries = "station:precip:snow:v1";

function missingIndex(error: unknown) {
  return error && typeof error === "object" && "code" in error && (error.code === "42P01" || error.code === dailySqlUnavailable);
}

export async function readWeatherDays<T extends Dated>(place: DailyPlace, series: string, first: string, through: string) {
  try {
    const { rows } = await dailyWeatherDatabase().pool.query<{ days: T[] }>(`
      SELECT COALESCE(jsonb_agg(r.reading ORDER BY r.ordinal) FILTER (WHERE r.ordinal IS NOT NULL), '[]') AS days
      FROM weather_day_blocks b LEFT JOIN weather_day_readings r USING (place_key, series, first_day)
      WHERE b.place_key=$1 AND b.series=$2 AND b.first_day=$3::date AND b.through_day >= $4::date
        AND (b.expires_at IS NULL OR b.expires_at > now())
      GROUP BY b.first_day`, [key(place), series, first, through]);
    return rows[0]?.days ?? null;
  } catch (error) {
    if (missingIndex(error)) return null;
    throw error;
  }
}

export async function saveWeatherDays<T extends Dated>(
  place: DailyPlace, series: string, first: string, through: string, expiresAt: Date | null, days: T[],
) {
  try {
    await dailyWeatherDatabase().transaction(async client => {
      const updated = await client.query(`
        INSERT INTO weather_day_blocks (place_key,series,first_day,through_day,expires_at) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT (place_key,series,first_day) DO UPDATE SET
          through_day=EXCLUDED.through_day, expires_at=EXCLUDED.expires_at, checked_at=now()
        WHERE weather_day_blocks.through_day <= EXCLUDED.through_day
        RETURNING 1`, [key(place), series, first, through, expiresAt]);
      if (!updated.rowCount) return;
      await client.query("DELETE FROM weather_day_readings WHERE place_key=$1 AND series=$2 AND first_day=$3", [key(place),series,first]);
      await client.query(`INSERT INTO weather_day_readings (place_key,series,first_day,ordinal,date,reading)
        SELECT $1,$2,$3,i,(r->>'date')::date,r FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY AS x(r,i)`,
        [key(place),series,first,JSON.stringify(days)]);
    });
  } catch (error) {
    // An app hot-reload can precede the optional index upgrade. The existing
    // read path still uses the raw receipts already committed to PostgreSQL.
    if (!missingIndex(error)) throw error;
  }
}

const fields = {
  snow: { name:"snowfall_cm", series:measuredDailySnowSeries },
  rain: { name:"rain_mm", series:"station:precip:rain:v1" },
  precip: { name:"precipitation_mm", series:"station:precip:precip:v1" },
  high: { name:"high_c", series:"station:temperature:high:v1" },
  low: { name:"low_c", series:"station:temperature:low:v1" },
} as const;
export type DailyFindField = keyof typeof fields;
export type DailyFindUnit = "in" | "cm" | "mm" | "c" | "f";

/** Look only inside the newest uninterrupted stretch of checked years.
 * A missing/unready newer bucket must be reconciled before any older result. */
export async function findIndexedDays(
  place: DailyPlace, from: string, until: string, field: DailyFindField, amount: number, unit: DailyFindUnit, inclusive: boolean,
) {
  const { name, series } = fields[field];
  const value = "r." + name;
  const lengthMm = unit === "in" ? amount * 25.4 : unit === "cm" ? amount * 10 : amount;
  const lowerBound = field === "snow" ? lengthMm / 10 : field === "high" || field === "low" ?
    (unit === "f" ? (amount - 32) * 5 / 9 : amount) : lengthMm;
  const length = field === "snow" ? value + " * 10" : value;
  // Recheck the exact same unit conversion and tolerance as the client.
  const matches = `${value} >= $5 AND CASE WHEN $8::boolean
    THEN d > 0 OR abs(d) < 1e-8 ELSE d > 0 AND abs(d) >= 1e-8 END`;
  const conversion = `CROSS JOIN LATERAL (SELECT CASE $7::text
    WHEN 'in' THEN ${length} / 25.4 WHEN 'cm' THEN ${length} / 10 WHEN 'mm' THEN ${length}
    WHEN 'f' THEN ${value} * 9 / 5 + 32 ELSE ${value}
    END - $6::double precision AS d) amount`;
  try {
    const { rows } = await dailyWeatherDatabase().pool.query<{ coveredFrom: string; newerUsable: number; days: unknown[] }>(`
      WITH years AS (
        SELECT first::date AS first, least((first + interval '1 year - 1 day')::date,$3::date) AS last
        FROM generate_series(date_trunc('year',$2::date::timestamp),date_trunc('year',$3::date::timestamp),'1 year') first
      ), checked AS (
        SELECT greatest($2::date, COALESCE((SELECT max(y.last) + 1
          FROM years y WHERE NOT EXISTS (
            SELECT 1 FROM weather_day_blocks b WHERE b.place_key=$1 AND b.series=$4
              AND b.first_day=y.first AND b.through_day >= y.last AND (b.expires_at IS NULL OR b.expires_at > now())
          )), $2::date)) AS first
      ), picked AS (
        SELECT r.date FROM weather_day_readings r CROSS JOIN checked c ${conversion}
        WHERE r.place_key=$1 AND r.series=$4 AND r.date BETWEEN c.first AND $3::date
          AND ${value} IS NOT NULL AND ${matches}
        ORDER BY r.date DESC LIMIT 1
      )
      SELECT to_char(c.first,'YYYY-MM-DD') AS "coveredFrom",
        (SELECT count(DISTINCT r.date)::integer FROM weather_day_readings r
          WHERE r.place_key=$1 AND r.series=$4 AND r.date >= c.first AND r.date <= $3::date
          AND (p.date IS NULL OR r.date > p.date) AND ${value} IS NOT NULL
          AND r.reading->>'reportKind' IS DISTINCT FROM 'storm') AS "newerUsable",
        COALESCE((SELECT jsonb_agg(r.reading ORDER BY r.ordinal) FROM weather_day_readings r ${conversion}
          WHERE r.place_key=$1 AND r.series=$4 AND r.date=p.date AND ${matches}), '[]') AS days
      FROM checked c LEFT JOIN picked p ON true`, [key(place),from,until,series,lowerBound - 1e-6,amount,unit,inclusive]);
    return rows[0] ?? null;
  } catch (error) {
    if (missingIndex(error)) return null;
    throw error;
  }
}

export function findIndexedSnow(place: DailyPlace, from: string, until: string, amount: number, unit: "in" | "cm" | "mm", inclusive: boolean) {
  return findIndexedDays(place, from, until, "snow", amount, unit, inclusive);
}

const aggregateFields = {
  ...fields,
  wind: { name:"wind_kmh", series:"station:wind:wind:v1" },
  gust: { name:"gust_kmh", series:"station:wind:gust:v1" },
  clear: { name:"condition", series:"estimate:era5:v1" },
} as const;
type AggregateField = keyof typeof aggregateFields;
const aggregateUnits: Record<AggregateField, readonly string[]> = {
  high:["f","c"], low:["f","c"], snow:["in","cm","mm"], rain:["in","cm","mm"], precip:["in","cm","mm"],
  wind:["mph","kmh","mps"], gust:["mph","kmh","mps"], clear:["boolean"],
};
const operations = ["sum","max","min","avg","count"] as const;
const operators = ["gt","gte","lt","lte","eq","ne"] as const;
type Constraint = { field: AggregateField; op: (typeof operators)[number]; amount: number; unit: string };
type AggregatePlan = {
  operation: (typeof operations)[number]; field?: AggregateField; groups: Constraint[][];
  from: string; until: string; estimate: boolean; rankYears?: true; winterSeries?: true; snowYear?: true; rollingDays?: number; midpoint?: true; monthOfYear?: true;
};
const estimateSeries = "estimate:era5:v1";
const isAggregateField = (v: unknown): v is AggregateField =>
  typeof v === "string" && Object.hasOwn(aggregateFields,v);
const validDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString().slice(0,10) === v;

export function parseDailyAggregate(raw: unknown, yesterday: string): AggregatePlan | null {
  if (typeof raw !== "string" || raw.length > 5200) return null;
  let input: Record<string, unknown>;
  try { input = record(JSON.parse(raw)); } catch { return null; }
  const operation = operations.find(value => value === input.operation);
  if (!operation ||
    !validDay(input.from) || !validDay(input.until) || input.from < "1940-01-01" || input.from > input.until ||
    input.until > yesterday || typeof input.estimate !== "boolean") return null;
  const { field, from, until, estimate } = input;
  const monthOfYear=input.monthOfYear===true ? {monthOfYear:true as const} : {};
  if(input.monthOfYear!==undefined && (input.monthOfYear!==true || input.rankYears!==undefined ||
    input.rollingDays!==undefined || input.winterSeries!==undefined))return null;
  const snowYear = input.snowYear === true;
  if(input.snowYear!==undefined && (!snowYear || field!=="snow" || operation!=="sum" ||
      !(input.rankYears===true || input.winterSeries===true))) return null;
  if (input.winterSeries !== undefined) {
    const end=Number(until.slice(0,4)), years=end-Number(from.slice(0,4));
    const winterEnd=snowYear ? end+"-07-31" : new Date(Date.UTC(end,2,0)).toISOString().slice(0,10);
    if(input.winterSeries !== true || operation !== "sum" || field !== "snow" || input.rankYears !== undefined ||
      input.rollingDays !== undefined || !from.endsWith(snowYear ? "-08-01" : "-12-01") || until!==winterEnd || years<2 || years>80) return null;
    return {operation,field,groups:[],from,until,estimate,winterSeries:true,...(snowYear ? {snowYear:true} : {})};
  }
  if (input.rollingDays !== undefined) {
    const days = Math.round((Date.parse(until)-Date.parse(from))/86_400_000)+1;
    if (input.rankYears !== undefined || typeof input.rollingDays !== "number" || !Number.isInteger(input.rollingDays) ||
      input.rollingDays < 2 || input.rollingDays > 30 || days < input.rollingDays || days > 11_000 ||
      !["max","min"].includes(operation) || (field !== "high" && field !== "low" && field !== "midpoint")) return null;
    return { operation, ...(field === "midpoint" ? {} : { field }), ...(field === "midpoint" ? { midpoint:true } : {}),
      groups:[], from, until, estimate, rollingDays:input.rollingDays };
  }
  if (input.rankYears !== undefined) {
    const years = Number(until.slice(0,4)) - Number(from.slice(0,4)) + (snowYear ? 0 : 1);
    if (input.rankYears !== true || operation !== "sum" || !isAggregateField(field) ||
      !["snow","rain","precip"].includes(field) || years < 2 || years > 10 ||
      !from.endsWith(snowYear ? "-08-01" : "-01-01") || !until.endsWith(snowYear ? "-07-31" : "-12-31")) return null;
    return { operation, field, groups:[], from, until, estimate, rankYears:true,...(snowYear ? {snowYear:true} : {}) };
  }
  if (operation !== "count") {
    if (!isAggregateField(field) || field === "clear" || operation === "sum" && !["rain","snow","precip"].includes(field)) return null;
    return { operation, field, groups:[], from, until, estimate,...monthOfYear };
  }
  if (!Array.isArray(input.groups) || !input.groups.length || input.groups.length > 24) return null;
  const groups: Constraint[][] = [];
  let length = 0;
  for (const group of input.groups) {
    if (!Array.isArray(group) || !group.length || (length += group.length) > 24) return null;
    const checks: Constraint[] = [];
    for (const value of group) {
      const test = record(value);
      const op = operators.find(value => value === test.op);
      if (!isAggregateField(test.field) || !op || typeof test.amount !== "number" || !Number.isFinite(test.amount) ||
        Math.abs(test.amount) > 1e5 || (!["high","low"].includes(test.field) && test.amount < 0) ||
        typeof test.unit !== "string" || !aggregateUnits[test.field].includes(test.unit)) return null;
      if (test.field === "clear" && (!estimate || test.op !== "eq" || test.amount !== 1 || input.groups.length !== 1 || group.length !== 1)) return null;
      checks.push({ field:test.field, op, amount:test.amount, unit:test.unit });
    }
    groups.push(checks);
  }
  return { operation, groups, from, until, estimate,...monthOfYear };
}
function fieldsNeeded(plan: AggregatePlan): AggregateField[] {
  return plan.midpoint ? ["high","low"] : plan.field ? [plan.field] : [...new Set(plan.groups.flat().map(test=>test.field))];
}
const seriesFor = (plan: AggregatePlan, field: AggregateField) => plan.estimate ? estimateSeries : aggregateFields[field].series;
type AggregateGap = { field: AggregateField; from: string; until: string };

export async function dailyAggregateGaps(place: DailyPlace, plan: AggregatePlan): Promise<AggregateGap[] | null> {
  const needed = plan.estimate ? fieldsNeeded(plan).slice(0,1) : fieldsNeeded(plan);
  try {
    const { rows } = await dailyWeatherDatabase().pool.query<AggregateGap>(`
      WITH needed AS (SELECT * FROM unnest($2::text[],$3::text[]) AS fields(field,series)),
      years AS (SELECT first::date AS first, least((first+interval '1 year - 1 day')::date,$5::date) AS last
        FROM generate_series(date_trunc('year',$4::date::timestamp),date_trunc('year',$5::date::timestamp),'1 year') first)
      SELECT n.field,to_char(greatest(y.first,$4::date),'YYYY-MM-DD') AS "from",to_char(y.last,'YYYY-MM-DD') AS until
      FROM years y CROSS JOIN needed n
      WHERE NOT EXISTS (SELECT 1 FROM weather_day_blocks b WHERE b.place_key=$1 AND b.series=n.series
        AND b.first_day=y.first AND b.through_day>=y.last AND (b.expires_at IS NULL OR b.expires_at>now()))
      ORDER BY y.first DESC,n.field`, [key(place),needed,needed.map(field=>seriesFor(plan,field)),plan.from,plan.until]);
    return rows;
  } catch (error) {
    if (missingIndex(error)) return null;
    throw error;
  }
}

function inUnitsSql(test: Constraint) {
  const v = test.field; // Validated enum: never free-form SQL or identifiers.
  if (test.unit === "f") return `(${v} * 9 / 5 + 32)`;
  if (test.unit === "mph") return `(${v} / 1.609344)`;
  if (test.unit === "mps") return `(${v} / 3.6)`;
  const length = v === "snow" ? "snow * 10" : v;
  if (test.unit === "in") return `(${length} / 25.4)`;
  if (test.unit === "mm" && v === "snow") return "(snow * 10)";
  if (test.unit === "cm" && v !== "snow") return `(${v} / 10)`;
  return v;
}

type AnnualContext = {
  year: number;
  ties: number;
  yearComparable: number;
  yearsWithData: number;
  months: { month:number; value:number|null; comparable:number; days:number; date:string|null }[];
  week: { start:string; end:string; date:string; value:number } | null;
};

type WinterRow = {from:string;until:string;days:number;comparable:number;snowDays:number|null;snowCm:number|null;peakDay:string|null};

type WeatherSpell = { value:number; span:number; start:string; end:string; date:string; peak:number; readings:{date:string; value:number}[] };

export async function runDailyAggregate(place: DailyPlace, plan: AggregatePlan) {
  const needed = fieldsNeeded(plan);
  const values: unknown[] = [key(place),plan.from,plan.until,[...new Set(needed.map(field=>seriesFor(plan,field)))]];
  const byMetric = needed.map(field => {
    const { name } = aggregateFields[field];
    values.push(seriesFor(plan,field));
    const observed = field === "clear"
      ? `CASE r.reading->>'condition' WHEN 'clear' THEN 1::double precision
          ELSE CASE WHEN NULLIF(r.reading->>'condition','') IS NOT NULL THEN 0::double precision END END`
      : `r.${name}`;
    return `('${field}', CASE WHEN r.series=$${values.length} THEN ${observed} END)`;
  }).join(",");
  const pivot = needed.map(field => `max(value) FILTER (WHERE metric='${field}') AS ${field}`).join(",");
  const comparable = needed.map(field => `${field} IS NOT NULL`).join(" AND ");
  const filters = plan.groups.map(group => "(" + group.map(test => {
    values.push(test.amount);
    const delta = `(${inUnitsSql(test)} - $${values.length}::double precision)`;
    const same = `abs(${delta}) < 1e-8`;
    return ({ gt:`(${delta} > 0 AND NOT (${same}))`,gte:`(${delta} > 0 OR ${same})`,
      lt:`(${delta} < 0 AND NOT (${same}))`,lte:`(${delta} < 0 OR ${same})`,eq:same,ne:`NOT (${same})` })[test.op];
  }).join(" AND ") + ")").join(" OR ");
  const field = plan.field;
  const result = plan.operation === "count" ? `count(*) FILTER (WHERE ${filters})::double precision` : `${plan.operation}(${field})`;
  const extremeDate = field && (plan.operation === "max" || plan.operation === "min") ?
    `(SELECT to_char(date,'YYYY-MM-DD') FROM days WHERE ${field} IS NOT NULL
      ORDER BY ${field} ${plan.operation === "max" ? "DESC" : "ASC"}, date ASC LIMIT 1)` : "NULL::text";
  const extremeSource = field && (plan.operation === "max" || plan.operation === "min") ?
    `(SELECT reading_source FROM candidates WHERE preference=1 AND metric='${field}'
      ORDER BY value ${plan.operation === "max" ? "DESC" : "ASC"}, date ASC LIMIT 1)` : "NULL::text";
  // One indexed read: totals and context share the same observed/estimated basis.
  // RANGE counts calendar days, so missing dates never masquerade as zero.
  const firstMonth = plan.snowYear ? 8 : 1;
  const annual = plan.rankYears ? `,
    ranked AS (
      SELECT extract(year FROM date${plan.snowYear ? " - interval '7 months'" : ""})::integer AS year, round(sum(${field})::numeric,6)::double precision AS value,
        count(*)::integer AS comparable FROM days GROUP BY 1
    ), winner AS (SELECT * FROM ranked ORDER BY value DESC, year DESC LIMIT 1),
    selected AS (
      SELECT d.date,d.${field} AS value FROM days d JOIN winner w ON d.date >= make_date(w.year,${firstMonth},1)
        AND d.date < make_date(w.year+1,${firstMonth},1)
    ), month_totals AS (
      SELECT extract(month FROM date)::integer AS month, sum(value) AS value,
        count(*)::integer AS comparable, (array_agg(date ORDER BY value DESC,date))[1] AS peak
      FROM selected GROUP BY 1
    ), windows AS (
      SELECT date, sum(value) OVER recent AS value, count(*) OVER recent AS comparable FROM selected
      WINDOW recent AS (ORDER BY date::timestamp RANGE BETWEEN interval '6 days' PRECEDING AND CURRENT ROW)
    ), best_week AS (
      SELECT date-6 AS start,date AS "end",value,(SELECT s.date FROM selected s
        WHERE s.date BETWEEN windows.date-6 AND windows.date ORDER BY s.value DESC,s.date LIMIT 1) AS date
      FROM windows WHERE comparable=7 AND value>0 ORDER BY value DESC,date LIMIT 1
    ), context AS (
      SELECT jsonb_build_object('year',w.year,'yearComparable',w.comparable,
        'yearsWithData',(SELECT count(*) FROM ranked),
        'ties',(SELECT count(*) FROM ranked WHERE value=w.value),
        'months',(SELECT jsonb_agg(jsonb_build_object('month',m,'value',t.value,'comparable',coalesce(t.comparable,0),
          'days',extract(day FROM make_date(w.year+CASE WHEN m<${firstMonth} THEN 1 ELSE 0 END,m,1)+interval '1 month - 1 day'),'date',t.peak) ORDER BY (m-${firstMonth}+12)%12)
          FROM generate_series(1,12) m LEFT JOIN month_totals t ON t.month=m),
        'week',(SELECT to_jsonb(b) FROM best_week b)) AS data FROM winner w
    )` : "";
  const winters=plan.winterSeries ? `,
    seasons AS (
      SELECT make_date(y,${plan.snowYear ? 8 : 12},1) AS first,make_date(y+1,${plan.snowYear ? 8 : 3},1)-1 AS last
      FROM generate_series(extract(year FROM $2::date)::int,extract(year FROM $3::date)::int-1) AS y
    ), winter_totals AS (
      SELECT first,last,last-first+1 AS days,count(snow)::int AS comparable,
        CASE WHEN count(snow)>0 THEN count(snow) FILTER (WHERE snow>1e-8)::int END AS snow_days,
        round(sum(snow)::numeric,6)::double precision AS snow_cm,
        (array_agg(date ORDER BY snow DESC,date) FILTER (WHERE snow>1e-8))[1] AS peak
      FROM seasons LEFT JOIN days ON date BETWEEN first AND last GROUP BY first,last
    ), winter_rows AS (
      SELECT jsonb_agg(jsonb_build_object('from',first,'until',last,'days',days,'comparable',comparable,
        'snowDays',snow_days,'snowCm',snow_cm,'peakDay',peak) ORDER BY first) AS data FROM winter_totals
    )` : "";
  const spellField = plan.midpoint ? "midpoint" : field;
  const spellBase = plan.midpoint ? ", spell_days AS (SELECT date,(high+low)/2 AS midpoint FROM days WHERE high IS NOT NULL AND low IS NOT NULL)" : "";
  const spellInput = plan.midpoint ? "spell_days" : "days";
  const spans = plan.rollingDays ? (plan.rollingDays === 3 ? [3,7] : [plan.rollingDays]) : [];
  const spell = spellBase + spans.map((span,i)=>{
    const n = "$" + values.push(span);
    const order = plan.operation === "max" ? "DESC" : "ASC";
    return `,
    moving_${i} AS (
      SELECT date, avg(${spellField}) OVER frame AS value, count(${spellField}) OVER frame AS n
      FROM ${spellInput}
      WINDOW frame AS (ORDER BY date::timestamp RANGE BETWEEN (${n}::int-1)*interval '1 day' PRECEDING AND CURRENT ROW)
    ), best_${i} AS (
      SELECT date-(${n}::int-1) AS start,date AS "end",value
      FROM moving_${i} WHERE n=${n} ORDER BY round(value::numeric,8) ${order},date DESC LIMIT 1
    ), spell_${i} AS (
      SELECT jsonb_build_object('start',w.start,'end',w."end",'date',p.date,'peak',p.${spellField},'value',w.value,'span',${n}::int,
        'readings',(SELECT jsonb_agg(jsonb_build_object('date',d.date,'value',d.${spellField}) ORDER BY d.date)
          FROM ${spellInput} d WHERE d.date BETWEEN w.start AND w."end")) AS data
      FROM best_${i} w CROSS JOIN LATERAL (SELECT date,${spellField} FROM ${spellInput}
        WHERE date BETWEEN w.start AND w."end" ORDER BY ${spellField} ${order},date LIMIT 1) p
    )`;
  }).join("");
  const monthBuckets=plan.monthOfYear ? `,
    monthly AS (
      SELECT extract(month FROM date)::int AS month, ${result} AS value,count(*)::int AS comparable
      FROM days WHERE ${comparable} GROUP BY 1
    )
  ` : "";
  const output = plan.rollingDays
    ? `(SELECT value FROM best_0) AS value,count(*)::integer AS comparable,NULL::text AS date,
      NULL::text AS source,(SELECT data FROM spell_0) AS spell,${spans.length>1 ? "(SELECT data FROM spell_1)" : "NULL::jsonb"} AS alternative,
      (SELECT jsonb_build_object('date',date,'value',${spellField}) FROM ${spellInput}
        ORDER BY ${spellField} ${plan.operation === "max" ? "DESC" : "ASC"} NULLS LAST,date LIMIT 1) AS "peakDay"`
    : plan.winterSeries
    ? `(SELECT sum(snow_cm) FROM winter_totals) AS value,(SELECT sum(comparable)::int FROM winter_totals) AS comparable,
      NULL::text AS date,NULL::text AS source,(SELECT data FROM winter_rows) AS "winterRows"`
    : plan.rankYears
    ? `(SELECT value FROM winner) AS value,count(*)::integer AS comparable,NULL::text AS date,
      NULL::text AS source,(SELECT data FROM context) AS annual`
    : `${result} AS value,count(*)::integer AS comparable,${extremeDate} AS date,${extremeSource} AS source`+
      (plan.monthOfYear ? `,(SELECT jsonb_agg(to_jsonb(monthly) ORDER BY month) FROM monthly) AS "monthRows",
        min(date)::text AS first,max(date)::text AS last` : "");
  const { rows } = await dailyWeatherDatabase().pool.query<{ value:number|null; comparable:number; date:string|null; source:string|null; annual?:AnnualContext; monthRows?:{month:number;value:number;comparable:number}[];first?:string;last?:string; winterRows?:WinterRow[]; spell?:WeatherSpell; alternative?:WeatherSpell; peakDay?:{date:string;value:number} }>(`
    WITH candidates AS (
      SELECT r.date,v.metric,v.value,r.reading->>'source' AS reading_source, row_number() OVER (PARTITION BY r.date,v.metric
        ORDER BY (r.reading->>'distanceKm')::double precision NULLS LAST,
          r.reading->>'source',r.ordinal) AS preference
      FROM weather_day_readings r
      CROSS JOIN LATERAL (VALUES ${byMetric}) AS v(metric,value)
      WHERE r.place_key=$1 AND r.date BETWEEN $2 AND $3 AND r.series=ANY($4::text[])
        AND v.value IS NOT NULL ${plan.winterSeries && !plan.snowYear ? "AND extract(month FROM r.date) IN (12,1,2)" : ""} AND r.reading->>'reportKind' IS DISTINCT FROM 'storm'
    ), days AS (SELECT date,${pivot} FROM candidates WHERE preference=1 GROUP BY date)${annual}${spell}${winters}${monthBuckets}
    SELECT ${output}
    ${plan.winterSeries ? "" : `FROM days WHERE ${comparable}`}`,values);
  const row = rows[0];
  return {
    value: row?.comparable ? row.value : null, comparable:row?.comparable ?? 0, date:row?.date ?? null, source:row?.source ?? null,
    ...(plan.monthOfYear ? {monthRows:row?.monthRows ?? [],first:row?.first,last:row?.last} : {}),
    ...(row?.annual ? { annual:row.annual } : {}),
    ...(row?.winterRows ? { winterRows:row.winterRows } : {}),
    ...(row?.spell ? { spell:row.spell } : {}),
    ...(row?.alternative ? { alternative:row.alternative } : {}),
    ...(row?.peakDay ? { peakDay:row.peakDay } : {}),
    measured: !plan.estimate, days:row?.winterRows?.reduce((n,winter)=>n+winter.days,0) ??
      Math.round((Date.parse(plan.until)-Date.parse(plan.from))/86_400_000)+1,
  };
}
