export function groqPlannerFormat(name: string, schema: object, supportsStrict?: boolean):
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: { name: string; strict: true; schema: object } };
export function groqPlannerWire(input: {
  name:string; schema:object; instructions:string; input:{question:string};
}, supportsTools?:boolean): {
  messages:{role:string;content:string}[];
  response_format?:ReturnType<typeof groqPlannerFormat>;
  tools?:unknown[];
  tool_choice?:object;
  parallel_tool_calls?:boolean;
};
export function groqDecisionOutput(choice:unknown,toolEnvelope?:boolean):string|null;
