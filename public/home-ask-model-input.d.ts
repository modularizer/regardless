import type { ParserRequest } from "../src/answer-tools/history-plan-platform.js";
import type { AskCard } from "./home-ask-intent.js";
export function homeAskModelInput(question: string, today: string, selected: string, previous: unknown, recent?: unknown, repair?: string): ParserRequest;
export function validateAskPlanningOutput(raw: unknown, name: string, today: string): AskCard | null;
