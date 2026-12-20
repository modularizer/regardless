export type AskClarification = {reason:"place"|"time"|"incompatible-scope"|"estimate";question:string;choices:string[]};
export const askClarificationSchema: object;
export function normalizeAskClarification(raw:unknown,options?:{allowEstimate?:boolean}):AskClarification|null;
export function shouldAskClarification(raw:unknown,question:string,options?:{answered?:boolean;estimateMissing?:boolean}):AskClarification|null;
