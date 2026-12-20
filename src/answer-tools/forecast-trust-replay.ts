/** Read-only agent rehearsal. Paired comparison on genuine saved forecasts and verified highs. */
import type { Database } from "../storage/database.js";
import { readDailyHighCases } from "./forecast-calibration-archive.js";
import { blendForecasts } from "./forecast-trust.js";
import { draftTrustPolicy, ForecastTrustPolicyError } from "./forecast-trust-policy.js";

export async function replayForecastTrust(db: Database, input: unknown, now = new Date()) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !["latitude", "longitude", "timezone", "leadDays", "rules"].includes(k))
  )
    throw new ForecastTrustPolicyError("Send a location, lead time and proposed trust rules.");
  const { latitude, longitude, timezone, leadDays, rules } = input as Record<string, unknown>;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    typeof timezone !== "string" ||
    timezone.length > 64 ||
    typeof leadDays !== "number" ||
    !Number.isInteger(leadDays) ||
    leadDays < 0 ||
    leadDays > 6
  )
    throw new ForecastTrustPolicyError("Use valid coordinates, timezone, and lead of 0–6 days.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(now);
  } catch {
    throw new ForecastTrustPolicyError("Use a valid place timezone.");
  }
  const proposed = draftTrustPolicy({ revision: 0, rules }).rules;
  const cases = await readDailyHighCases(db, { latitude, longitude, timezone }, { asOf: now, metric: "temperature", leadDays: [leadDays] });
  const paired = cases
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((row) => {
      if (row.sources.filter((source) => source.value !== null).length < 2) return [];
      const context = { metric: "temperature" as const, leadDays, month: Number(row.date.slice(5, 7)) };
      const base = blendForecasts(row.sources, context),
        candidate = blendForecasts(row.sources, context, proposed);
      if (base.mean === null || candidate.mean === null || Math.abs(candidate.mean - base.mean) < 1e-9) return [];
      return [{ date: row.date, base: Math.abs(base.mean - row.observedC), candidate: Math.abs(candidate.mean - row.observedC) }];
    })
    .slice(-30);
  const measured = paired.length >= 12;
  const mae = (key: "base" | "candidate") => Math.round((paired.reduce((sum, row) => sum + row[key], 0) / paired.length) * 100) / 100;
  return {
    mode: "retrospective-preview",
    metric: "air-temperature-daily-high",
    leadDays,
    matchedDays: paired.length,
    firstDate: paired[0]?.date ?? null,
    lastDate: paired.at(-1)?.date ?? null,
    baselineMaeC: measured ? mae("base") : null,
    candidateMaeC: measured ? mae("candidate") : null,
    message: measured
      ? "This compares both policies on the same recent days where the proposed policy changed the result. Reusing these days to tune rules is not independent validation. Nothing was saved."
      : "Fewer than 12 verified matching days changed under those rules. There is not enough evidence to compare them. Nothing was saved.",
  };
}
