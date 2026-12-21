export function groqPlannerFormat(name: string, schema: object, supportsStrict?: boolean):
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: { name: string; strict: true; schema: object } };
