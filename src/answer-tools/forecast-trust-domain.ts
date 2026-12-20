import { models } from "../weather/model.js";
import { nwsSource } from "../weather/nws.js";
import { parseTrustRules, type TrustRule } from "./forecast-trust.js";

export class ForecastTrustPolicyError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export const trustSources = [...models.map(([id, label]) => ({ id, label })), { id: nwsSource, label: "Weather.gov" }];
const sourceIds = new Set(trustSources.map(({ id }) => id));
export type ForecastTrustPolicy = { revision: number; rules: TrustRule[]; autoLearn: boolean; updatedAt: string | null };
export function parsePolicyRules(input: unknown) {
  let rules: TrustRule[];
  try {
    rules = parseTrustRules(input);
  } catch (error) {
    throw new ForecastTrustPolicyError(error instanceof Error ? error.message : "Invalid trust rules.");
  }
  if (rules.some((rule) => !sourceIds.has(rule.source))) throw new ForecastTrustPolicyError("Choose a supported forecast source.");
  return rules;
}
export function draftTrustPolicy(input: unknown) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "revision" && key !== "rules" && key !== "autoLearn")
  )
    throw new ForecastTrustPolicyError("Send the current revision and the ordered list of rules.");
  const { revision, rules, autoLearn } = input as Record<string, unknown>;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0 || revision >= 2_000_000_000)
    throw new ForecastTrustPolicyError("A valid current revision is required.");
  if (autoLearn !== undefined && typeof autoLearn !== "boolean")
    throw new ForecastTrustPolicyError("Choose whether to learn weights from verified history.");
  return { revision, rules: parsePolicyRules(rules), ...(autoLearn === undefined ? {} : { autoLearn }) };
}
export const defaultForecastTrustPolicy = (): ForecastTrustPolicy => ({ revision: 0, rules: [], autoLearn: false, updatedAt: null });
