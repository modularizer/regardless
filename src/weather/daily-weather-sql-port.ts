/** The daily index only needs parameterized statements and atomic writes. */
type Row = Record<string, unknown>;
export interface DailyWeatherSqlClient {
  query<T extends Row = Row>(statement: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}
export interface DailyWeatherSqlDatabase {
  pool: DailyWeatherSqlClient;
  transaction<T>(work: (client: DailyWeatherSqlClient) => Promise<T>): Promise<T>;
}
export const dailySqlUnavailable = "daily_weather_sql_unavailable";
