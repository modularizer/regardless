/** Owner-approved, immutable recipes. No executable source or arbitrary network destinations. */
import { randomUUID } from "node:crypto";
import type { Database, DatabaseClient } from "../storage/database.js";
import { appendEvent } from "../events/postgres.js";
import { parseBoardDisplay, type BoardDisplay, BoardError } from "./agent-board.js";
import { agentMvpTools, runAgentMvpTool } from "./agent-mvp.js";

type Scalar = string | number | boolean;
type ScalarType = "string" | "number" | "boolean";
type Parameter = { name: string; type: ScalarType; required: boolean };
type Binding = { parameter: string } | { literal: Scalar };
type Tool = "search_weather_log" | "search_trails" | "search_aurora" | "search_custom_reports";
const reducerFields = [
  "temperatureC",
  "precipitationMm",
  "precipitationProbabilityPct",
  "windSpeedKmh",
  "humidityPct",
  "visibilityKm",
  "snowDepthCm",
] as const;
type Reducer = { op: "count" } | { op: "average" | "min" | "max"; field: (typeof reducerFields)[number] };
type Definition = { id: string; name: string; description: string } & (
  | { kind: "view"; display: BoardDisplay }
  | { kind: "analysis"; tool: Tool; params: Parameter[]; bindings: Record<string, Binding>; viewId?: string; reducer?: Reducer }
);
interface Row {
  id: string;
  definition: unknown;
  created_at: Date;
  approved_at: Date | null;
}
const owner = "self-hosted";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const parameterName = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const allowed = new Set<Tool>(["search_weather_log", "search_trails", "search_aurora", "search_custom_reports"]);
export class AgentRegistryError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function object(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || (keys && Object.keys(value).some((k) => !keys.includes(k))))
    throw new AgentRegistryError("Unexpected definition fields.");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, optional = false) {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || (!optional && !value.trim()) || value.length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw new AgentRegistryError("Invalid definition text.");
  return value.trim();
}
function id(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) throw new AgentRegistryError("Invalid definition ID.");
  return value;
}
function scalar(value: unknown): value is Scalar {
  return typeof value === "string"
    ? value.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(value)
    : typeof value === "number"
      ? Number.isFinite(value) && Math.abs(value) <= 1e12
      : typeof value === "boolean";
}
function readOnlyTool(value: unknown) {
  const spec = agentMvpTools.find((item) => item.name === value && item.name !== "draft_weather_record");
  if (!spec || !allowed.has(spec.name as Tool)) throw new AgentRegistryError("Choose an allowlisted read-only analysis tool.");
  return spec;
}
function parseParams(input: unknown): Parameter[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 12) throw new AgentRegistryError("Use at most 12 scalar parameters.");
  const seen = new Set<string>();
  return input.map((raw) => {
    const { name, type, required } = object(raw, ["name", "type", "required"]);
    if (
      typeof name !== "string" ||
      !parameterName.test(name) ||
      Object.hasOwn(Object.prototype, name) ||
      seen.has(name) ||
      (type !== "string" && type !== "number" && type !== "boolean") ||
      (required !== undefined && typeof required !== "boolean")
    )
      throw new AgentRegistryError("Invalid or repeated parameter.");
    seen.add(name);
    return { name, type, required: required !== false };
  });
}
function parseReducer(value: unknown, tool: string): Reducer | undefined {
  if (value === undefined) return undefined;
  const raw = object(value, ["op", "field"]);
  if (raw.op === "count" && Object.keys(raw).length === 1) return { op: "count" };
  const field = reducerFields.find((value) => value === raw.field);
  if (tool === "search_weather_log" && field && (raw.op === "average" || raw.op === "min" || raw.op === "max"))
    return { op: raw.op, field };
  throw new AgentRegistryError("Choose count, or average/min/max of a listed weather-log measurement.");
}
export function parseAgentDefinition(input: unknown): Definition {
  const row = object(input),
    common = { id: id(row.id), name: text(row.name, 100), description: text(row.description, 500, true) };
  if (row.kind === "view") {
    object(row, ["id", "kind", "name", "description", "display"]);
    try {
      return { ...common, kind: "view", display: parseBoardDisplay(row.display) };
    } catch (error) {
      if (error instanceof BoardError) throw new AgentRegistryError(error.message);
      throw error;
    }
  }
  if (row.kind !== "analysis") throw new AgentRegistryError("Choose a view or an analysis.");
  object(row, ["id", "kind", "name", "description", "tool", "params", "bindings", "viewId", "reducer"]);
  const spec = readOnlyTool(row.tool),
    params = parseParams(row.params);
  const props = spec.inputSchema.properties;
  const bindings: Record<string, Binding> = {};
  for (const [target, value] of Object.entries(object(row.bindings ?? {}, Object.keys(props)))) {
    const binding = object(value, ["parameter", "literal"]),
      prop = object(props[target]);
    if (Object.keys(binding).length !== 1) throw new AgentRegistryError("Bind each tool input to one parameter or literal.");
    if (Object.hasOwn(binding, "parameter")) {
      const param = params.find((p) => p.name === binding.parameter);
      if (!param || param.type !== prop.type || (spec.inputSchema.required.includes(target) && !param.required))
        throw new AgentRegistryError("Tool input and declared parameter types or requirements do not match.");
      bindings[target] = { parameter: param.name };
    } else {
      if (!scalar(binding.literal) || typeof binding.literal !== prop.type)
        throw new AgentRegistryError("Tool input literal type does not match.");
      bindings[target] = { literal: binding.literal };
    }
  }
  if (spec.inputSchema.required.some((key) => !Object.hasOwn(bindings, key)))
    throw new AgentRegistryError("A required tool input has no binding.");
  if (params.some((param) => !Object.values(bindings).some((binding) => "parameter" in binding && binding.parameter === param.name)))
    throw new AgentRegistryError("Each declared parameter must have a tool input binding.");
  const reducer = parseReducer(row.reducer, spec.name);
  return {
    ...common,
    kind: "analysis",
    tool: spec.name as Tool,
    params,
    bindings,
    ...(reducer ? { reducer } : {}),
    ...(row.viewId === undefined ? {} : { viewId: id(row.viewId) }),
  };
}
function entry(row: Row) {
  return {
    ...parseAgentDefinition(row.definition),
    createdAt: row.created_at.toISOString(),
    approvedAt: row.approved_at?.toISOString() ?? null,
  };
}
async function find(client: DatabaseClient, key: string, locked = false) {
  return (await client.query<Row>("SELECT * FROM agent_registry WHERE owner_id=$1 AND id=$2" + (locked ? " FOR UPDATE" : ""), [owner, key]))
    .rows[0];
}
async function event(client: DatabaseClient, key: string, type: string, sequence: number, now: Date) {
  await appendEvent(client, {
    id: randomUUID(),
    type,
    version: 1,
    aggregateId: key,
    aggregateSequence: sequence,
    scope: { ownerId: owner },
    correlationId: key,
    occurredAt: now.toISOString(),
    recordedAt: now.toISOString(),
    payload: { definitionId: key },
  });
}
export async function listAgentRegistry(db: Database, options: { includeDrafts?: boolean } = {}) {
  const { rows } = await db.pool.query<Row>(
    "SELECT * FROM agent_registry WHERE owner_id=$1 AND ($2::boolean OR approved_at IS NOT NULL) ORDER BY created_at DESC,id LIMIT 50",
    [owner, options.includeDrafts === true],
  );
  return rows.map(entry);
}
export async function registerAgentDefinition(db: Database, input: unknown) {
  const definition = parseAgentDefinition(input);
  return db.transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner + ":agent-registry"]);
    const previous = await find(client, definition.id);
    if (previous) throw new AgentRegistryError("That definition ID already exists. Register a new version instead.", 409);
    const count =
      (await client.query<{ count: number }>("SELECT count(*)::int AS count FROM agent_registry WHERE owner_id=$1", [owner])).rows[0]
        ?.count ?? 0;
    if (count >= 50) throw new AgentRegistryError("The registry already contains 50 definitions.", 409);
    const now = new Date();
    const saved = (
      await client.query<Row>("INSERT INTO agent_registry(owner_id,id,definition,created_at) VALUES($1,$2,$3::jsonb,$4) RETURNING *", [
        owner,
        definition.id,
        JSON.stringify(definition),
        now,
      ])
    ).rows[0];
    if (!saved) throw new Error("Definition not registered.");
    await event(client, definition.id, "agentDefinition.registered", 1, now);
    return entry(saved);
  });
}
export async function approveAgentDefinition(db: Database, input: unknown) {
  const key = id(object(input, ["id"]).id);
  return db.transaction(async (client) => {
    const row = await find(client, key, true);
    if (!row) throw new AgentRegistryError("Definition not found.", 404);
    if (row.approved_at) return entry(row);
    const definition = parseAgentDefinition(row.definition);
    if (definition.kind === "analysis" && definition.viewId) {
      const view = await find(client, definition.viewId);
      if (!view?.approved_at || parseAgentDefinition(view.definition).kind !== "view")
        throw new AgentRegistryError("Approve the linked view first.", 409);
    }
    const now = new Date();
    const saved = (
      await client.query<Row>("UPDATE agent_registry SET approved_at=$3 WHERE owner_id=$1 AND id=$2 RETURNING *", [owner, key, now])
    ).rows[0];
    if (!saved) throw new Error("Definition not approved.");
    await event(client, key, "agentDefinition.approved", 2, now);
    return entry(saved);
  });
}
export async function runAgentDefinition(db: Database, input: unknown) {
  const request = object(input, ["id", "params"]),
    key = id(request.id);
  const row = await find(db.pool, key);
  if (!row?.approved_at) throw new AgentRegistryError("Approved definition not found.", 404);
  const definition = parseAgentDefinition(row.definition);
  if (definition.kind === "view") {
    object(request.params ?? {}, []);
    return { id: key, kind: "view" as const, display: definition.display };
  }
  const supplied = object(
    request.params ?? {},
    definition.params.map((p) => p.name),
  );
  for (const param of definition.params) {
    if (!Object.hasOwn(supplied, param.name)) {
      if (param.required) throw new AgentRegistryError("Missing required parameter: " + param.name);
    } else if (!scalar(supplied[param.name]) || typeof supplied[param.name] !== param.type)
      throw new AgentRegistryError("Wrong parameter type: " + param.name);
  }
  const args = Object.fromEntries(
    Object.entries(definition.bindings).flatMap(([target, binding]) =>
      "literal" in binding
        ? [[target, binding.literal]]
        : Object.hasOwn(supplied, binding.parameter)
          ? [[target, supplied[binding.parameter]]]
          : [],
    ),
  );
  const result = await runAgentMvpTool(db, { tool: definition.tool, input: args });
  const reduction = definition.reducer ? reduce(result, definition.reducer) : undefined;
  const view = definition.viewId ? await find(db.pool, definition.viewId) : undefined;
  const parsed = view?.approved_at ? parseAgentDefinition(view.definition) : undefined;
  return {
    id: key,
    kind: "analysis" as const,
    result,
    ...(reduction ? { reduction } : {}),
    ...(parsed?.kind === "view" ? { display: parsed.display } : {}),
  };
}

/** Aggregate only the bounded result set the underlying tool actually returned. */
function reduce(result: Awaited<ReturnType<typeof runAgentMvpTool>>, reducer: Reducer) {
  const data = result.data;
  const rows =
    result.tool === "search_weather_log"
      ? result.data.entries
      : result.tool === "search_trails" || result.tool === "search_custom_reports"
        ? result.data.reports
        : result.tool === "search_aurora"
          ? result.data.observations
          : [];
  const truncated = !!data && typeof data === "object" && "truncated" in data && data.truncated === true;
  const common = { ...reducer, returnedRows: rows.length, truncated, scope: "returned-rows" as const };
  if (reducer.op === "count") return { ...common, value: rows.length, sampleCount: rows.length };
  const values =
    result.tool === "search_weather_log"
      ? result.data.entries.flatMap((entry) => {
          const value = entry.measurements[reducer.field];
          return typeof value === "number" && Number.isFinite(value) ? [value] : [];
        })
      : [];
  const value = values.length
    ? reducer.op === "min"
      ? Math.min(...values)
      : reducer.op === "max"
        ? Math.max(...values)
        : values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
  return { ...common, value, sampleCount: values.length };
}
