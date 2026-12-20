/** Validate the GET transport before passing the recipe through the same validators as POST. */
export class VisualGetError extends Error {
  readonly status = 400;
}
export const visualGetMaxBytes = 12_288;
const keys = new Set([
  "format",
  "width",
  "theme",
  "accent",
  "condition",
  "isDay",
  "title",
  "detail",
  "component",
  "props",
  "view",
  "boardId",
  "block",
  "source",
]);
const components = new Set(["metrics", "series", "list", "text", "report", "weather", "forecast-comparison", "condition-timeline"]);
const unsafeKeys = new Set(["__proto__", "prototype", "constructor"]);
const fail = (message: string): never => {
  throw new VisualGetError(message);
};
function integer(value: string, field: string, min: number, max: number): number {
  if (!/^(?:0|[1-9][0-9]{0,4})$/.test(value)) fail("Invalid " + field + ".");
  const n = Number(value);
  if (n < min || n > max) fail("Invalid " + field + ".");
  return n;
}
function jsonObject(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("Invalid JSON render data.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("Render data must be a JSON object.");
  let visited = 0;
  function inspect(value: unknown, depth: number) {
    if (depth > 12 || ++visited > 2048) fail("Render data is too complex.");
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (unsafeKeys.has(key)) fail("Reserved render field.");
        inspect(child, depth + 1);
      }
    }
  }
  inspect(parsed, 0);
  return parsed as Record<string, unknown>;
}
export function parseVisualGet(rawUrl: string): { boardId?: string; visual: Record<string, unknown> } {
  if (new TextEncoder().encode(rawUrl).byteLength > visualGetMaxBytes || !rawUrl.startsWith("/agentVisual?") || rawUrl.includes("#"))
    return fail("Invalid or oversized render URL.");
  const params = new Map<string, string>();
  const query = rawUrl.slice("/agentVisual?".length);
  for (const piece of query.split("&")) {
    const separator = piece.indexOf("=");
    if (separator < 1) fail("Each render parameter needs a value.");
    let key: string, value: string;
    try {
      key = decodeURIComponent(piece.slice(0, separator).replaceAll("+", " "));
      value = decodeURIComponent(piece.slice(separator + 1).replaceAll("+", " "));
    } catch {
      return fail("Invalid render URL encoding.");
    }
    if (!keys.has(key) || params.has(key)) fail("Unknown or duplicate render parameter.");
    params.set(key, value);
  }
  const take = (name: string) => {
    const result = params.get(name);
    params.delete(name);
    return result;
  };
  const format = take("format") ?? "svg",
    width = take("width"),
    theme = take("theme"),
    accent = take("accent"),
    boardId = take("boardId");
  if (!["svg", "png", "gif", "mp4"].includes(format)) fail("Unknown render format.");
  if (boardId !== undefined && !/^[a-zA-Z0-9_-]{22}$/.test(boardId)) fail("Invalid board ID.");
  if (accent !== undefined && (!theme || theme.startsWith("{") || !/^#[0-9a-fA-F]{6}$/.test(accent)))
    fail("An accent needs a theme preset and a six-digit hex color.");
  const visual: Record<string, unknown> = { format };
  if (width !== undefined) visual.width = integer(width, "width", 320, 960);
  if (theme !== undefined)
    visual.theme = theme.startsWith("{") ? jsonObject(theme) : accent === undefined ? theme : { preset: theme, accent };
  const component = take("component"),
    props = take("props"),
    view = take("view"),
    block = take("block"),
    source = take("source");
  const condition = take("condition"),
    isDay = take("isDay"),
    title = take("title"),
    detail = take("detail");
  const weather = [condition, isDay, title, detail].some((x) => x !== undefined);
  const stored = source !== undefined || block !== undefined || (boardId !== undefined && !component && !view && !weather);
  if ([component !== undefined, view !== undefined, stored, weather].filter(Boolean).length !== 1)
    fail("Choose one render target: weather, a component, a view, or a saved board.");
  if (stored) {
    if (!boardId || (source !== undefined && source !== "board") || props !== undefined) fail("A saved board render needs a board ID.");
    visual.fromBoard = block === undefined ? {} : { blockIndex: integer(block, "block", 0, 5) };
  } else if (component !== undefined) {
    if (!components.has(component) || props === undefined) return fail("Choose a supported component and provide JSON props.");
    const data = jsonObject(props);
    if (Object.hasOwn(data, "type")) fail("Set the component type in the component parameter only.");
    visual.component = { ...data, type: component };
  } else if (view !== undefined) {
    if (props !== undefined) fail("Use view or component props, not both.");
    visual.view = jsonObject(view);
  } else {
    if (props !== undefined || condition === undefined) fail("A weather render needs a condition.");
    visual.condition = condition;
    if (isDay !== undefined) {
      if (isDay !== "true" && isDay !== "false") fail("isDay must be true or false.");
      visual.isDay = isDay === "true";
    }
    if (title !== undefined) visual.title = title;
    if (detail !== undefined) visual.detail = detail;
  }
  return boardId === undefined ? { visual } : { boardId, visual };
}
