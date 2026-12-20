export type ReportKind = "social" | "news" | "site";
export interface PublicWeatherReport {
  sourceId: string;
  sourceLabel: string;
  kind: ReportKind;
  url: string;
  title: string;
  snippet: string;
  publishedAt: string | null;
  photoCount: number;
  photo?: { thumbnail: string; credit: string; license: string };
}
