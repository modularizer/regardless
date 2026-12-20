/** Browser data ports for the current-hour comparison. */
import { currentForecastHistoryWith, type CurrentPayload, type CurrentReaders } from "../answer-tools/current-forecast-domain.js";
import { liveHomeForecastUrl } from "../answer-tools/home-weather.js";
import { weeklyModelUrl } from "../answer-tools/weekly-forecast-domain.js";
import { parseWeeklyLocation } from "../weather/location-query.js";
import { dateInZone, models, shiftDay } from "../weather/model.js";
import { localPersonal } from "./personal-store.js";
import { readBrowserProviderRevisions } from "./provider-weather-runtime.js";

const saved: NonNullable<CurrentReaders["saved"]> = async (coords, _first, _last, target, metric) => {
  const place = parseWeeklyLocation(coords, target);
  const day = dateInZone(target, place.timezone);
  const first = new Date(+target - 8 * 86_400_000);
  const selection = metric === "apparent_temperature" ? "apparentTemperature" : "temperature";
  // Compare forecast receipts already captured. Do not fetch past model runs to make up gaps.
  const requests: { url: URL; model?: CurrentPayload["model"] }[] = Array.from({ length: 8 }, (_, i) => ({
    url: weeklyModelUrl(place, shiftDay(day, -i), selection),
  }));
  if (metric === "temperature_2m") {
    requests.push(...(["auto", ...models.map(([id]) => id)] as const).flatMap(model =>
      [12, 8].map(count => ({ url: liveHomeForecastUrl(place, model, count), model })),
    ));
  }
  const result = await Promise.allSettled(requests.map(async ({ url, model }) =>
    (await readBrowserProviderRevisions(url, first, target)).map(row => ({
      family: "open-meteo" as const, body: new TextDecoder().decode(row.body), captureId: row.id, retrievedAt: row.retrievedAt,
      ...(model ? { model } : {}),
    })),
  ));
  return {
    snapshots: result.flatMap(entry => entry.status === "fulfilled" ? entry.value : []),
    unreadable: result.filter(entry => entry.status === "rejected").length,
  };
};

export function browserCurrentForecastHistory(input: unknown, owner: string) {
  return currentForecastHistoryWith(input, new Date(), { personal: place => localPersonal.weather(owner, place), saved });
}
