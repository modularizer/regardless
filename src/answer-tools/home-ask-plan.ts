import { decideLocalWorkflow } from "./local-qwen-planner.js";
import { searchHomePublic } from "./home-public-search.js";
import { cleanAskLanguage, validAskPrompt } from "../../public/home-ask-language.js";
/** A bounded presentation planner. It never receives weather rows, profile data or coordinates. */
import { askCapabilityGap, askWording } from "../../public/home-ask-intent.js";
import { homeAskWorkflowInput, validateWorkflowDecision, type WorkflowInput } from "../../public/home-ask-workflow-plan.js";
import { homeAskModelInput, validateAskPlanningOutput } from "../../public/home-ask-model-input.js";
import { isHostProgramModel } from "./host-claude-bridge.js";
import { validDay } from "../weather/model.js";
import { type ParserRequest, selectHomeAskInterpreter, selectHistoryInterpreter } from "./history-plan-platform.js";

export async function planHomeAsk(input: unknown, installed?: (config: ParserRequest) => Promise<unknown>, cancellation?:AbortSignal) {
  const p: Record<string, unknown> =
    input && typeof input === "object" && !Array.isArray(input) ? Object.fromEntries(Object.entries(input)) : {};
  if (Object.keys(p).length === 1 && p.publicSearch) return searchHomePublic(p.publicSearch);
  if (Object.keys(p).length === 1 && p.workflow !== undefined) {
    const config = homeAskWorkflowInput(p.workflow);
    if (!config) return { status: "invalid" } as const;
    const { today, model, evidence, finishOnly } = p.workflow as WorkflowInput;
    const interpret = model === "host-claude-code" || isHostProgramModel(model) ? installed
      : model === undefined ? selectHistoryInterpreter(true) : selectHomeAskInterpreter(model,cancellation);
    if (!interpret) return { status: "unconfigured" } as const;
    const local = typeof model==="string" && (model === "host-ollama" || model.startsWith("host-ollama:"));
    const decision = local ? await decideLocalWorkflow(config.input.question,async question=>{
      cancellation?.throwIfAborted();
      return interpret({...config,input:{...config.input,question}});
    },today,evidence,finishOnly===true) : validateWorkflowDecision(await interpret(config), today, evidence, finishOnly);
    return decision ? { status: "ready", decision } as const : { status: "invalid" } as const;
  }
  const { question, today, selected, previous, recent, allowCloud, model, repair } = p;
  if (
    typeof question !== "string" ||
    !validAskPrompt(question) ||
    typeof today !== "string" ||
    typeof selected !== "string" ||
    !validDay(today) ||
    !validDay(selected) ||
    allowCloud !== true ||
    (repair !== undefined && (typeof repair !== "string" || repair.length > 480)) ||
    Object.keys(p).some((key) => !["question", "today", "selected", "previous", "recent", "allowCloud", "model", "repair"].includes(key))
  )
    return { status: "invalid" } as const;
  const interpret = (model === "host-claude-code" || isHostProgramModel(model)) ? installed
    : model === undefined ? selectHistoryInterpreter(true) : selectHomeAskInterpreter(model,cancellation);
  if (!interpret) return { status: "unconfigured" } as const;
  const request=homeAskModelInput(cleanAskLanguage(question), today, selected, previous, recent, typeof repair === "string" ? repair : undefined);
  const result=await interpret(request);
  const card=validateAskPlanningOutput(result,request.name,today);
  const wording = askWording(result), capabilityGap = askCapabilityGap(result);
  return card ? ({ status: "ready", card, ...(wording ? { wording } : {}), ...(capabilityGap ? { capabilityGap } : {}) } as const) : ({ status: "invalid" } as const);
}
