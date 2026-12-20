/** Examples of typed filters. */
import { $, input, node } from "./ask-state.js";
import { syncRefinements } from "./ask-submit.js";
import { closeSuggestions, updateTokens } from "./ask-suggestions.js";

const querySheet = $("ask-query-sheet");

const queryExamples = [
  ["Wind readings yesterday, above 12 mph in the morning", "date:yesterday metric:wind source:observed hours:06..11 value:>=12mph"],
  ["Estimated temperature at 7 a.m. on a past date", "date:2025-01-15 metric:temperature source:estimate hour:07"],
];

const help = $("ask-query-examples");

export function fillQuery(query) {
  input.value = query;
  syncRefinements();
  updateTokens();
  input.focus();
  input.setSelectionRange(query.length, query.length);
  closeSuggestions();
}

export function showQuerySheet(copyText) {
  const fallback = typeof copyText === "string";
  $("ask-query-title").textContent = fallback ? "Copy query" : "Query syntax";
  help.hidden = fallback;
  $("ask-query-copy-fallback").hidden = !fallback;
  if (!querySheet.open) querySheet.showModal();
  if (fallback) {
    const field = $("ask-query-text");
    field.value = copyText;
    field.focus();
    field.select();
  }
}

export function bindQueryHelp() {
  help.append(node("p", "Type filters in the same box you ask questions in. A query searches one day for the place shown above.", "muted"));

  for (const [caption, example] of queryExamples) {
    const article = node("div", undefined, "ask-query-example");
    article.append(node("strong", caption), node("code", example));
    const use = node("button", "Use this query", "secondary");
    use.type = "button";
    use.addEventListener("click", () => {
      querySheet.close();
      fillQuery(example);
    });
    article.append(use);
    help.append(article);
  }

  help.append(
    node(
      "p",
      "Use C, km/h or mm by default. You can also type F, mph or in. Repeat value: to require every comparison, or use -source:estimate to exclude estimates.",
      "muted",
    ),
  );

  $("ask-query-help").addEventListener("click", () => showQuerySheet());
}
