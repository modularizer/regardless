/** Persistence contract: insertion must be idempotent and history immutable. */
import type { ForecastSnapshot } from "../domain/forecast.js";
export interface ForecastRepository {
  insertSnapshots(snapshots: readonly ForecastSnapshot[]): Promise<number>;
  findHistory(locationKey: string, targetAt: string): Promise<readonly ForecastSnapshot[]>;
}
