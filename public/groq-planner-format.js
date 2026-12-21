/** Groq's strict decoder rejects the nested multi-step decision schema. Keep
 * strict decoding for simple cards; the workflow still validates every JSON
 * decision against its own tool, argument, evidence and rendering rules. */
export function groqPlannerFormat(name, schema, supportsStrict = true) {
  if (!supportsStrict || name === "weather_workflow_decision") return { type: "json_object" };
  return { type: "json_schema", json_schema: { name, strict: true, schema } };
}

const workflowName="weather_workflow_decision";
const record=value=>value && typeof value==="object" && !Array.isArray(value) ? value : {};
const string={type:"string"}, integer={type:"integer"};
const menu={
  weather_day:{tool:"weather-day",description:"Read temperatures, conditions, wind and precipitation for a date. Use forecast today or later, observed for station measurements, or estimate only if requested.",required:["date","source"],properties:{date:string,source:{type:"string",enum:["observed","estimate","forecast"]},place:string}},
  weather_summary:{tool:"weather-summary",description:"Compute a typed weather statistic from the archive. Use one validated /stats/ path per call.",required:["path"],properties:{path:string,place:string}},
  public_weather_search:{tool:"web-search",description:"Search public sources using a short non-personal query.",required:["query"],properties:{query:string}},
  inspect_weather_card:{tool:"inspect-ui",description:"Inspect the visible weather card or a specific date or cell.",required:["target"],properties:{target:string,date:string,offset:integer}},
  annotate_weather_card:{tool:"annotate-ui",description:"Apply a visual mark to a previously inspected weather card target.",required:["target","effect"],properties:{target:string,effect:string,date:string,lead:integer}},
  edit_weather_presentation:{tool:"dom-script",description:"Make a requested visual change through the safe dom API only.",required:["code"],properties:{code:string}},
  finish_weather_answer:{description:"Give the final response grounded in successful evidence. Cite the exact evidence IDs and use the requested units.",required:["message","citations"],properties:{message:string,citations:{type:"array",items:string},detail:string,presentation:{type:"array",items:string}}},
};

export function groqPlannerWire(input,supportsTools=true) {
  if (input.name!==workflowName || !supportsTools) return {
    response_format:groqPlannerFormat(input.name,input.schema,supportsTools),
    messages:[{role:"system",content:input.instructions},{role:"user",content:JSON.stringify(input.input)}],
  };
  let context=input.input;
  try {
    const decoded=JSON.parse(input.input.question);
    if (decoded && typeof decoded.question==="string" && Array.isArray(decoded.evidence)) context=decoded;
  } catch { /* A simple question remains a valid test input. */ }
  const withoutExamples=input.instructions.slice(Math.max(0,input.instructions.indexOf("You are the bounded")));
  const toolMap=Object.entries(menu).map(([name,item])=>name+" = "+(item.tool ?? "finish")).join(", ");
  return {
    tools:Object.entries(menu).filter(([name])=>!context.finishOnly || name==="finish_weather_answer").map(([name,item])=>({
      type:"function",function:{name,description:item.description,parameters:{type:"object",additionalProperties:false,required:item.required,properties:item.properties}},
    })),
    tool_choice:context.finishOnly ? {type:"function",function:{name:"finish_weather_answer"}} : "required",
    parallel_tool_calls:false,
    messages:[{role:"system",content:"Call exactly one available function each turn. Available function names correspond to app tools: "+toolMap+
      ". Submit function arguments only, never another action wrapper. Tool results arrive as evidence in the next turn. Never finish before checking a source.\n"+withoutExamples},
      {role:"user",content:JSON.stringify(context)}],
  };
}

export function groqDecisionOutput(choice,toolEnvelope=false) {
  const message=record(record(choice).message);
  if(message.role!=="assistant") return null;
  const calls=message.tool_calls;
  if (toolEnvelope) {
    if (!["tool_calls","stop"].includes(choice.finish_reason) || !Array.isArray(calls) || calls.length!==1) return null;
    const call=record(calls[0]), fn=record(call.function);
    if(call.type!=="function" || !Object.hasOwn(menu,fn.name) || typeof fn.arguments!=="string" || fn.arguments.length>8_192) return null;
    const definition=menu[fn.name];
    let args;
    try { args=JSON.parse(fn.arguments); } catch { return null; }
    if(!args || typeof args!=="object" || Array.isArray(args) || Object.keys(args).some(key=>!Object.hasOwn(definition.properties,key))) return null;
    return JSON.stringify(definition.tool ? {action:"tool",tool:definition.tool,args} : {action:"finish",...args});
  }
  if (choice.finish_reason!=="stop" || (calls!=null && (!Array.isArray(calls) || calls.length!==0))) return null;
  return typeof message.content==="string" ? message.content : null;
}
