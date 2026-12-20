/** PostgreSQL inputs for the shared blend and verification computation. */
import type { Database } from "../storage/database.js";
import { record } from "../weather/model.js";
import { weeklyForecastEvolution, type WeeklyReaders } from "./weekly-forecast-evolution.js";
import { readForecastTrustPolicy } from "./forecast-trust-policy.js";
import { readDailyHighCases } from "./forecast-calibration-archive.js";
import { forecastBlendWith } from "./forecast-blend-domain.js";

function location(input: unknown) {
  const { latitude, longitude, timezone } = record(input);
  // The weekly reader validates the same request before calibration.
  return { latitude: Number(Number(latitude).toFixed(4)), longitude: Number(Number(longitude).toFixed(4)), timezone: String(timezone) };
}
export async function forecastBlend(db: Database | null, input: unknown, now = new Date(), readers?: WeeklyReaders) {
  const [forecast, policy] = await Promise.all([weeklyForecastEvolution(db, input, now, readers), readForecastTrustPolicy(db)]);
  const metric = forecast.metric === "apparentTemperature" ? ("apparentTemperature" as const) : ("temperature" as const);
  const matched = db
    ? await readDailyHighCases(db, location(input), {
        asOf: now,
        metric,
        leadDays: forecast.days.map((_, index) => index),
      }).catch(() => null)
    : null;
  return forecastBlendWith(forecast, policy, matched, db ? "The verification archive is unavailable." : "Local history is disabled.");
}
