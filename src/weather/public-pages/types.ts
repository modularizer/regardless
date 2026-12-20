/** A published local calendar day, not a modeled observation or an hourly series. */
export type PublisherPlace = { latitude: number; longitude: number; timezone: string; name?: string; region?: string };
export type PublishedDay = {
  date: string;
  high: number | null;
  low: number | null;
  windKmh?: number | null;
  precipitationProbability?: number | null;
  condition?: string | null;
};
export type PublishedPage = { rows: PublishedDay[]; label?: string };
export type Publisher = {
  id: string;
  label: string;
  host: string;
  cityName?: boolean;
  adapterFile: string;
  page(place: PublisherPlace): URL | null | Promise<URL | null>;
  parse(html: string, place: PublisherPlace, at: Date): PublishedPage | null;
};
