import type { AskClarification } from "./home-ask-clarify.js";
export type WorkflowInput = {
  question:string; today:string; selected:string; model?:string; allowCloud:true; temperatureUnit?:"f"|"c";
  evidence: {id:string;tool:"weather-summary"|"weather-day"|"web-search"|"inspect-ui"|"annotate-ui"|"dom-script";result:unknown}[]; finishOnly?:boolean;
};
export type WorkflowCall =
  | {tool:"weather-summary";args:{path:string;place?:string}}
  | {tool:"weather-day";args:{date:string;source:"observed"|"estimate";place?:string}}
  | {tool:"web-search";args:{query:string}}
  | {tool:"dom-script";args:{code:string}}
  | {tool:"inspect-ui";args:{target:string;date?:string;offset?:number}}
  | {tool:"annotate-ui";args:{target:string;effect:string;date?:string;lead?:number}};
export type WorkflowDecision = ({action:"tool"} & WorkflowCall) | {action:"tools";calls:WorkflowCall[]} |
  {action:"finish";message:string;citations:string[];detail?:string;presentation?:string[];clarification?:AskClarification};
export const workflowDecisionSchema: object;
export const askWorkflowToolNames: readonly string[];
export function homeAskWorkflowInput(input: unknown): {
  name:"weather_workflow_decision";schema:object;instructions:string;input:{question:string;today:string}
} | null;
export function validateWorkflowDecision(raw:unknown,today:string,evidence?:{id:string}[],finishOnly?:boolean): WorkflowDecision | null;
