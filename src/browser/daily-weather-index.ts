export const snowSearchSeries = "station:precip:snow:storm:v1";
export async function readWeatherDays<T>(..._args: unknown[]): Promise<T[] | null> { return null; }
export async function saveWeatherDays(..._args: unknown[]) {}
export async function findIndexedDays(..._args: unknown[]) { return null; }
type AggregateField = "rain" | "snow" | "precip" | "high" | "low" | "wind" | "gust";
type Plan = { from:string; until:string; estimate:boolean; field?:AggregateField };
export function parseDailyAggregate(..._args:unknown[]): Plan|null { return null; }
export async function dailyAggregateGaps(..._args:unknown[]): Promise<{field:AggregateField;from:string;until:string}[]|null> { return null; }
export async function runDailyAggregate(..._args:unknown[]) { return null; }
