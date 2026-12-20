/** IndexedDB input for the shared forecast-revision analysis. */
import {
  readLiveModel, weeklyForecastEvolutionWith, weeklyModelUrl,
  type WeeklyPayload, type WeeklyReaders,
} from "../answer-tools/weekly-forecast-domain.js";
import { dateInZone, shiftDay } from "../weather/model.js";
import { readBrowserProviderRevisions } from "./provider-weather-runtime.js";

const daysToCheck = 15;
const versionsToShow = 8;
const saved: NonNullable<WeeklyReaders["saved"]> = async (place, first, _last, asOf, metric, count) => {
  const today = dateInZone(asOf, place.timezone);
  // Check only the exact, date-keyed requests used for this view. Never reconstruct revisions
  // from a reanalysis or make past-dated network requests here.
  const earliest = new Date(+asOf - (daysToCheck - 1) * 86_400_000);
  const checks = await Promise.allSettled(Array.from({ length: daysToCheck }, async (_, i) => {
    const date = shiftDay(today, -i);
    // A request older than the shared forecast window cannot contribute to this period.
    if (shiftDay(date, count) < dateInZone(first, place.timezone)) return [];
    return readBrowserProviderRevisions(weeklyModelUrl(place, date, metric, count), earliest, asOf);
  }));
  const snapshots: WeeklyPayload[] = [];
  let unreadable = 0;
  for (const check of checks) {
    if (check.status === "rejected") { unreadable++; continue; }
    for (const row of check.value) {
      if (Date.parse(row.retrievedAt) > +asOf) continue;
      snapshots.push({
        family: "open-meteo", body: new TextDecoder().decode(row.body),
        captureId: row.id, retrievedAt: row.retrievedAt,
      });
    }
  }
  return { snapshots: snapshots.sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt)).slice(0, versionsToShow), unreadable };
};

export async function browserWeeklyForecastEvolution(input: unknown, now = new Date()) {
  return weeklyForecastEvolutionWith(input, now, {
    liveModel: readLiveModel,
    // Weather.gov is not browser-readable on the static app's tested origins.
    liveNws: async () => null,
    saved,
  });
}
