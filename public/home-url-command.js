import { appActionAllowed, localAppCard } from "./home-ask-app-actions.js";
import { localAskCard } from "./home-ask-intent.js";
import { validAskPrompt } from "./home-ask-language.js";

// External links open existing views. Preference changes require a deliberate
// click; arbitrary strings are never dispatched to UI controls.
export const urlOpenedActions = Object.freeze(["home","knots","calendar","surf","guide","places","options","compare","storms"]);
export function parseHomeUrlCommand(params) {
  const commands = params.getAll("command"), questions = params.getAll("q");
  if (commands.length + questions.length === 0) return null;
  if (commands.length + questions.length !== 1) return {error:"Use one command or one question per link."};
  if (commands.length) return appActionAllowed(commands[0]) ? { action:commands[0] } : {error:"Unknown Regardless command."};
  const question=questions[0].trim();
  return question.length <= 480 && !/[\x00-\x1f\x7f]/.test(question) && validAskPrompt(question)
    ? {question} : {error:"Use a short, plain-text weather question."};
}
export function planHomeUrlCommand(input, context) {
  if (input.error) return input;
  const action = input.action ?? localAppCard(input.question,context.today)?.path;
  if (appActionAllowed(action)) return {action, automatic:urlOpenedActions.includes(action)};
  const card = localAskCard(input.question,context);
  if (card && ["day","forecast","history","years","archive","chart","marine","sky","search","reply"].includes(card.view) &&
      !card.clarification && !(card.view==="search" && /^\/web-search(?:\/|$)/.test(card.path))) return {card};
  return {question:input.question};
}
