import type { ParserRequest } from "../src/answer-tools/history-plan-platform.js";
export const groqModelLabel: string;
export const groqKey: (key: unknown) => string | null;
export function requestGroqJSON(input: ParserRequest, key: string, signal?: AbortSignal, transport?: typeof fetch): Promise<unknown>;
