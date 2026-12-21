import type { DailyWeatherSqlDatabase } from "./daily-weather-sql-port.js";
import { providerDatabase } from "./provider-archive.js";

export function dailyWeatherDatabase(): DailyWeatherSqlDatabase {
  return providerDatabase();
}
