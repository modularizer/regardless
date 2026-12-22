/** Browser implementation of the same planner model seam used by the hosted runtime. */
import type { ParserRequest } from "../answer-tools/history-plan-platform.js";
import { availableBrowserAskModels, browserModelConfigured, interpretBrowserQuestion } from "./question-model.js";

export const hostWeatherModelEnabled = () => false;
export const runPrivateQuestionParser = (input: ParserRequest, transport?: typeof fetch) =>
  browserModelConfigured() ? interpretBrowserQuestion(input, transport) : Promise.resolve(undefined);
export function selectHistoryInterpreter(authorized: boolean, transport?: typeof fetch) {
  return authorized && browserModelConfigured() ? (input: ParserRequest) => interpretBrowserQuestion(input, transport) : null;
}


export const homeAskModels = availableBrowserAskModels;
export function selectHomeAskInterpreter(model: unknown, cancellation?: AbortSignal) {
  if (typeof model !== "string" || !(model === "browser-device" || model === "browser-groq" || model === "browser-cloudflare" || model === "browser-gemini" || /^browser-remote:[\w./:-]{1,128}$/.test(model))) return null;
  return (input: ParserRequest) => interpretBrowserQuestion(input, fetch, model, cancellation);
}
