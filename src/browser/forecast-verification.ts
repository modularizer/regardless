/** Calibrate from timestamped browser receipts and imported measured maxima, without a backfill request. */
import { forecastBlendWith } from "../answer-tools/forecast-blend-domain.js";
import { maxVerifiedDates, type HistoricDailyHigh } from "../answer-tools/forecast-calibration.js";
import { completeLocalDailyHigh } from "../answer-tools/verified-daily-high.js";
import { weeklyModelUrl } from "../answer-tools/weekly-forecast-domain.js";
import { resolveLocalTime } from "../personal-weather/log-domain.js";
import { parseWeeklyLocation, type Location } from "../weather/location-query.js";
import { dateInZone, models, record, shiftDay } from "../weather/model.js";
import { parseHourly } from "../weather/providers.js";
import {
  browserOutcomes, browserTrustSources, draftBrowserTrustPolicy, evidenceBatch,
  readBrowserTrustPolicy, requireForecastProfile, saveBrowserTrustPolicy, saveBrowserVerifiedHighs,
} from "./forecast-verification-storage.js";
import { readBrowserProviderRevisions, type ProviderReceipt } from "./provider-weather-runtime.js";
import { browserWeeklyForecastEvolution } from "./weekly-forecast.js";

const clockFormat = (zone: string) => new Intl.DateTimeFormat("en-GB", {
  timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const dayMs = 86_400_000;
const parseModelHighs = (receipt: ProviderReceipt, start: number, end: number) => {
  const hourly = record(record(JSON.parse(new TextDecoder().decode(receipt.body))).hourly);
  return models.map(([id]) => ({
    id, value: completeLocalDailyHigh(parseHourly(hourly, "temperature_2m_" + id), new Date(start), new Date(end)),
  }));
};

async function readCases(owner: string, location: Location, asOf: Date, leads: readonly number[]): Promise<HistoricDailyHigh[]> {
  const outcomes = await browserOutcomes(owner, location, asOf, maxVerifiedDates);
  const clock = clockFormat(location.timezone).format(asOf);
  const dayRequests = new Map<string, Promise<ProviderReceipt[]>>();
  const matched: HistoricDailyHigh[] = [];
  // At most 120 days × 7 leads. Reuse each issue-day lookup across different target dates,
  // and keep only one batch's decompressed receipts in memory. This performs no network I/O.
  for (let offset = 0; offset < outcomes.length; offset += 8) {
    dayRequests.clear();
    await Promise.all(outcomes.slice(offset, offset + 8).flatMap(day => leads.map(async leadDays => {
      const issueDate = shiftDay(day.date, -leadDays);
      let cutoff: number;
      try {
        cutoff = Date.parse(resolveLocalTime(issueDate + "T" + clock.slice(0, 5), location.timezone)) +
          Number(clock.slice(6, 8)) * 1000 + asOf.getUTCMilliseconds();
      } catch { return; } // No comparable unambiguous local issue hour for this case.
      const first = cutoff - dayMs, zone = location.timezone;
      const requests: Promise<ProviderReceipt[]>[] = [];
      for (let date = dateInZone(new Date(first), zone); date <= issueDate; date = shiftDay(date, 1)) {
        const url = weeklyModelUrl(location, date, "temperature");
        const key = url.href + "|" + cutoff;
        let pending = dayRequests.get(key);
        if (!pending) {
          pending = readBrowserProviderRevisions(url, new Date(first), new Date(cutoff));
          dayRequests.set(key, pending);
        }
        requests.push(pending);
      }
      const receipts = (await Promise.all(requests)).flat().sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt) || b.id.localeCompare(a.id));
      for (const receipt of receipts) {
        const sources = parseModelHighs(receipt, day.windowStart, day.windowEnd);
        if (!sources.some(source => source.value !== null)) continue;
        matched.push({
          date: day.date, leadDays, observedC: day.measuredHighC, observationSource: day.observationSource, sources,
          vintages: [{ family: "open-meteo", captureId: receipt.id, retrievedAt: receipt.retrievedAt,
            issuedAt: null, cutoffAt: new Date(cutoff).toISOString() }],
        });
        break;
      }
    })));
  }
  return matched;
}

export function browserVerificationHandler(route: string, method: string, owner: string) {
  const get = method === "GET", post = method === "POST";
  if (!(get && ["forecastBlend", "forecastTrustPolicy"].includes(route)) &&
      !(post && ["draftForecastTrustPolicy", "saveForecastTrustPolicy", "reviewVerifiedDailyHighs", "importVerifiedDailyHighs"].includes(route)))
    return undefined;
  return async (input: unknown) => {
    await requireForecastProfile(owner);
    switch (route) {
      case "forecastTrustPolicy": return { ...(await readBrowserTrustPolicy(owner)), sources: browserTrustSources };
      case "draftForecastTrustPolicy": return draftBrowserTrustPolicy(input);
      case "saveForecastTrustPolicy": return saveBrowserTrustPolicy(owner, input);
      case "reviewVerifiedDailyHighs": {
        const { location, days } = evidenceBatch(input, new Date());
        return { location, count: days.length, sources: [...new Set(days.map(day => day.observationSource))] };
      }
      case "importVerifiedDailyHighs": return saveBrowserVerifiedHighs(owner, input);
      default: {
        const asOf = new Date(), location = parseWeeklyLocation(input, asOf);
        const [forecast, policy] = await Promise.all([browserWeeklyForecastEvolution(input, asOf), readBrowserTrustPolicy(owner)]);
        const leads = forecast.days.flatMap((day, lead) =>
          forecast.sources.some(source => Number.isFinite(source.current?.days.find(item => item.date === day.date)?.high)) ? [lead] : []);
        const matched = forecast.metric === "temperature" && leads.length ? await readCases(owner, location, asOf, leads).catch(() => null) : [];
        return forecastBlendWith(forecast, policy, matched, "The browser verification archive couldn’t be read.");
      }
    }
  };
}
