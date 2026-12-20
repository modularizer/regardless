export const weatherPagePath: RegExp;
export const weatherPathTail: string;
export function resolveWeatherDate(input?: string | null, reference?: string | null): string | null;
export function parseWeatherPath(path: string): { date: string; view: Record<string, string> } | null;
export function formatWeatherPath(date: string, state: Record<string, string | number | null | undefined>): string;
export const appPathTail: string;
export const appPagePath: RegExp;
export const unknownWeatherPath: RegExp;
export function weatherPathQuestion(path: string): string | null;
export function weatherDocumentHeaders(headers?: { accept?: string; "sec-fetch-dest"?: string }): boolean;
export function parseKnotPath(path: string): { knot: string | null; step: number } | null;

export function parseWeatherLocationPath(path: string): {
  path: string; kind: string; prefix: string; latitude?: number; longitude?: number; names?: string[]; invalid?: boolean;
};
export function comparisonYears(value: unknown, before?: number): number[] | null;
