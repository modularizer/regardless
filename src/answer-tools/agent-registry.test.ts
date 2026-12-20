import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { Database } from "../storage/database.js";
import {
  parseAgentDefinition,
  registerAgentDefinition,
  approveAgentDefinition,
  listAgentRegistry,
  runAgentDefinition,
} from "./agent-registry.js";

const analysis = () => ({
  id: randomUUID(),
  kind: "analysis",
  name: "Trail status by sport",
  tool: "search_trails",
  params: [{ name: "sport", type: "string" }],
  bindings: { sport: { parameter: "sport" }, kind: { literal: "condition" } },
});
const display = { title: "Trail report snapshot", blocks: [{ type: "text", heading: "Note", text: "Use stamped observations." }] };

describe("agent registry recipe validation", () => {
  it("rejects code, write drafts, unknown arguments, and mismatched types", () => {
    const base = analysis();
    expect(parseAgentDefinition(base)).toMatchObject({ tool: "search_trails" });
    expect(() => parseAgentDefinition({ ...base, reducer: { op: "average", field: "temperatureC" } })).toThrow("listed weather-log");
    expect(() => parseAgentDefinition({ ...base, reducer: { op: "count", field: "arbitrary" } })).toThrow("listed weather-log");
    expect(() => parseAgentDefinition({ ...base, tool: "draft_weather_record" })).toThrow("read-only");
    expect(() => parseAgentDefinition({ ...base, bindings: { url: { literal: "https://outside.invalid" } } })).toThrow("fields");
    expect(() => parseAgentDefinition({ ...base, params: [{ name: "sport", type: "number" }] })).toThrow("types");
    expect(() => parseAgentDefinition({ ...base, expression: "SELECT *" })).toThrow("fields");
    expect(() =>
      parseAgentDefinition({
        id: randomUUID(),
        name: "Disallowed",
        kind: "view",
        display: { title: "x", blocks: [{ type: "html", heading: "x" }] },
      }),
    ).toThrow("Unsupported");
  });
});
describe.skipIf(!process.env.RASTER_TEST_DATABASE_URL)("registry PostgreSQL", () => {
  it("keeps an owner's definitions pending until approval and runs one read-only tool", async () => {
    const db = new Database(process.env.RASTER_TEST_DATABASE_URL ?? "");
    const viewId = randomUUID(),
      recipe = { ...analysis(), viewId, reducer: { op: "count" } };
    try {
      await registerAgentDefinition(db, { id: viewId, kind: "view", name: "Snapshot", display });
      await registerAgentDefinition(db, recipe);
      expect((await listAgentRegistry(db)).some((row) => row.id === recipe.id)).toBe(false);
      expect((await listAgentRegistry(db, { includeDrafts: true })).some((row) => row.id === recipe.id)).toBe(true);
      await expect(runAgentDefinition(db, { id: recipe.id, params: { sport: "running" } })).rejects.toMatchObject({ status: 404 });
      await expect(approveAgentDefinition(db, { id: recipe.id })).rejects.toMatchObject({ status: 409 });
      await approveAgentDefinition(db, { id: viewId });
      await approveAgentDefinition(db, { id: recipe.id });
      expect(await runAgentDefinition(db, { id: recipe.id, params: { sport: "running" } })).toMatchObject({
        display,
        kind: "analysis",
        result: { tool: "search_trails" },
        reduction: { op: "count", value: 0, truncated: false, scope: "returned-rows" },
      });
      await expect(runAgentDefinition(db, { id: recipe.id, params: { sport: 5 } })).rejects.toThrow("Wrong parameter type");
      await expect(registerAgentDefinition(db, recipe)).rejects.toMatchObject({ status: 409 });
      const { rows } = await db.pool.query("SELECT payload FROM domain_events WHERE aggregate_id=$1", [recipe.id]);
      expect(rows).toEqual([{ payload: { definitionId: recipe.id } }, { payload: { definitionId: recipe.id } }]);
    } finally {
      await db.close();
    }
  });
});
