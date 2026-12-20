/** Resolve the latest snowfall from historical data, never a future forecast. */
import { dateText, temp } from "./same-date-weather.js";
import { searchBlocks } from "./weather-search.js";
const dayMs = 86_400_000;
const offset = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
const snowCode = /\bsnow(?:fall|ing)?\b/i;
const dateName = date => dateText(date, { weekday: "short", month: "short", day: "numeric" });
const inches = cm => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(cm / 2.54);
const report = (date, station, measurement, estimate) => {
  const observed = !!(station || measurement);
  const total = measurement?.snowfallCm ?? estimate?.snowfallCm;
  const trace = measurement?.trace === true;
  const kind = measurement ? "Measured" : estimate ? "Estimated" : "Reported";
  const answer = trace ? "Trace" : Number.isFinite(total) ? (total / 2.54 < 0.01 ? "<0.01″" : inches(total) + "″") : "Amount not recorded";
  const day = station ?? estimate ?? measurement;
  const evidence = measurement?.source ?? (estimate ? (estimate.source ?? "Historical weather analysis").replace(/ historical estimate$/i, "") : station?.source ?? "Nearby weather station");
  const caption = trace ? "Trace of snow reported " + dateName(date) + "."
    : !Number.isFinite(total) ? "Snow was reported " + dateName(date) + ", but the station didn’t record how much."
      : measurement ? answer + " measured in the report for " + dateName(date) + "."
        : observed ? "Snow was reported " + dateName(date) + ". Estimated snowfall: " + answer + "."
          : "Latest estimate: " + answer + " on " + dateName(date) + ". No station total for that date.";
  return { date, kind, amount: answer, day, message: caption, source: evidence,
    note: measurement ? "Station reporting day; the snow may have fallen before the report date."
      : estimate && observed ? "Snow was observed; the amount comes from a historical weather estimate."
        : undefined };
};

export function latestSnowAnswer(observedRows, estimates, from, until) {
  const within = row => row?.date >= from && row.date <= until;
  const observed = observedRows.filter(row => row?.kind === "station" && within(row));
  const modeled = estimates.filter(row => row?.kind === "estimate" && within(row));
  const byDate = [...new Set([...observed, ...modeled].map(row => row.date))].sort().reverse();
  for (const date of byDate) {
    const rows = observed.filter(row => row.date === date);
    const measurement = rows.find(row => row.trace === true || Number.isFinite(row.snowfallCm) && row.snowfallCm > 0);
    const station = rows.find(row => row.snowObserved === true ||
      row.conditionEstimated !== true && snowCode.test(row.condition ?? ""));
    // An observed zero is not the same as an unavailable total. A station zero
    // disallows an estimate for that day unless it separately reported snow.
    const measuredZero = rows.some(row => row.snowfallCm === 0 && !row.trace);
    const estimate = date === until && !station ? null
      : modeled.find(item => item.date === date && Number.isFinite(item.snowfallCm) && item.snowfallCm > 0);
    if (measurement || station || (estimate && !measuredZero))
      return report(date, station, measurement, measuredZero && !measurement ? null : estimate);
  }
  return null;
}

export async function readLastSnow({ today, read, signal }) {
  const from = offset(today, -63);
  let usable = 0, failures = 0;
  function isEvidence(row) {
    return Number.isFinite(row?.snowfallCm) || row?.snowObserved === true || row?.trace === true;
  }
  for (const part of searchBlocks(from, today)) {
    if (signal.aborted) return null;
    // The archive works in completed days. Read today's station observations
    // separately so a missing archive day cannot hide a snow report from today.
    const actual = read("homePastWeather", {
      ...part, observationSource: "station", searchDetails: "1", todayObserved: "1", snowDetails: "1",
    });
    const count = part.end === today ? part.count - 1 : part.count;
    const estimate = count > 0 ? read("homePastWeather", {
      count, end: part.end === today ? offset(today, -1) : part.end,
      observationSource: "era5", searchDetails: "1",
    }) : Promise.resolve({});
    const [a, e] = await Promise.allSettled([actual, estimate]);
    failures += Number(a.status === "rejected") + Number(e.status === "rejected");
    const stations = a.status === "fulfilled" ? [...(a.value.days ?? []), ...(a.value.snowRecords ?? [])] : [];
    const estimates = e.status === "fulfilled" ? e.value.days ?? [] : [];
    usable += [...stations, ...estimates].filter(isEvidence).length;
    const match = latestSnowAnswer(stations, estimates, from, today);
    if (match) return match;
  }
  if (signal.aborted) return null;
  const message = failures ? "I couldn’t check all the records, so I can’t tell when it last snowed."
    : usable ? "No snowfall in the available records I checked over the last 64 days."
      : "No usable snowfall records were available for the last 64 days.";
  return { message };
}

export function lastSnowReadings(day) {
  if (!day) return [];
  return [
    Number.isFinite(day.high) && ["High", temp(day.high)],
    Number.isFinite(day.low) && ["Low", temp(day.low)],
    Number.isFinite(day.windKmh) && ["Wind", Math.round(day.windKmh / 1.609344) + " mph"],
    Number.isFinite(day.rainMm) && ["Rain", inches(day.rainMm / 10) + "″"],
  ].filter(Boolean);
}
