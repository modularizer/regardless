/** Provider adapters return provenance-aware forecast records. */
import type { ForecastSnapshot } from "../domain/forecast.js";
export interface ForecastProvider {
  readonly id: string;
  fetchForecast(locationKey: string, signal?: AbortSignal): Promise<readonly ForecastSnapshot[]>;
}
