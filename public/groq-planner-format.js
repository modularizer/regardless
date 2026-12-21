/** Groq's strict decoder rejects the nested multi-step decision schema. Keep
 * strict decoding for simple cards; the workflow still validates every JSON
 * decision against its own tool, argument, evidence and rendering rules. */
export function groqPlannerFormat(name, schema, supportsStrict = true) {
  if (!supportsStrict || name === "weather_workflow_decision") return { type: "json_object" };
  return { type: "json_schema", json_schema: { name, strict: true, schema } };
}
