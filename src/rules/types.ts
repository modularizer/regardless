/** Untrusted notification rules must be validated and interpreted, never eval'd. */
export type RuleExpression =
  | { readonly kind: "and" | "or"; readonly operands: readonly RuleExpression[] }
  | { readonly kind: "not"; readonly operand: RuleExpression }
  | {
      readonly kind: "comparison";
      readonly functionName: string;
      readonly operator: ">" | ">=" | "<" | "<=" | "==" | "!=";
      readonly value: number;
    };
