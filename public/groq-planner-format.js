/** Groq's strict decoder rejects the nested multi-step decision schema. Keep
 * strict decoding for simple cards; the workflow still validates every JSON
 * decision against its own tool, argument, evidence and rendering rules. */
export function groqPlannerFormat(name, schema, supportsStrict = true) {
  if (!supportsStrict || name === "weather_workflow_decision") return { type: "json_object" };
  return { type: "json_schema", json_schema: { name, strict: true, schema } };
}

const decisionName="submit_weather_decision";
const workflowName="weather_workflow_decision";
const record=value=>value && typeof value==="object" && !Array.isArray(value) ? value : {};

export function groqPlannerWire(input,supportsTools=true) {
  if (input.name!==workflowName || !supportsTools) return {
    response_format:groqPlannerFormat(input.name,input.schema,supportsTools),
    messages:[{role:"system",content:input.instructions},{role:"user",content:JSON.stringify(input.input)}],
  };
  // Keep the internal model request shared, but send the actual user question
  // and tool evidence as one JSON object rather than escaped nested JSON.
  let context=input.input;
  try {
    const decoded=JSON.parse(input.input.question);
    if (decoded && typeof decoded.question==="string" && Array.isArray(decoded.evidence)) context=decoded;
  } catch { /* Non-workflow transport tests may use a simple question. */ }
  return {
    tools:[{type:"function",function:{
      name:decisionName,description:"Submit the next permitted weather tool calls, or an answer based on the returned evidence.",
      parameters:{...input.schema,required:["action"]},
    }}],
    tool_choice:{type:"function",function:{name:decisionName}},
    parallel_tool_calls:false,
    messages:[{role:"system",content:"Call submit_weather_decision exactly once each turn. The JSON examples below are the function arguments, not plain chat replies.\n"+input.instructions},
      {role:"user",content:JSON.stringify(context)}],
  };
}

export function groqDecisionOutput(choice,toolEnvelope=false) {
  const message=record(record(choice).message);
  if(message.role!=="assistant") return null;
  const calls=message.tool_calls;
  if (toolEnvelope) {
    if (choice.finish_reason!=="tool_calls" || !Array.isArray(calls) || calls.length!==1) return null;
    const call=record(calls[0]), fn=record(call.function);
    return call.type==="function" && fn.name===decisionName && typeof fn.arguments==="string" ? fn.arguments : null;
  }
  if (choice.finish_reason!=="stop" || (calls!=null && (!Array.isArray(calls) || calls.length!==0))) return null;
  return typeof message.content==="string" ? message.content : null;
}
