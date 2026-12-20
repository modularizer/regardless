import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { saveAuroraObservation } from "../aurora/observations.js";
import { parseEntry, savePersonalWeather } from "../personal-weather/log.js";
import { saveSportsReport } from "../sports/store.js";
import { Database } from "../storage/database.js";
import { agentMvpTools, runAgentMvpTool } from "./agent-mvp.js";

const place = { latitude: 43.5421, longitude: -120.4427, timezone: "UTC" };
const day = { ...place, date: "2025-03-12" };
const draftInput = { ...place, localTime: "2025-03-12T12:03", kind: "observation", hairLength: "Long", measurements: { temperatureC: 0 } };

describe("agent tool contract", () => {
  it("exposes only bounded read and draft tools with stable view identifiers", () => {
    expect(agentMvpTools.map((tool) => [tool.name, tool.view])).toEqual([
      ["inspect_code_branch", "agent-code-branch"],
      ["edit_code_branch", "agent-code-branch"],
      ["open_code_draft_pr", "agent-code-pr"],
      ["request_code_release", "agent-release-review"],
      ["execute_approved_release", "agent-release-review"],
      ["get_home_layout", "personal-home-layout"],
      ["update_home_layout", "personal-home-layout"],
      ["upload_home_asset", "personal-home-asset"],
      ["list_public_weather_sources", "public-weather-catalog"],
      ["discover_public_weather", "public-weather-reports"],
      ["list_regardless_reference", "regardless-reference-list"],
      ["read_regardless_reference", "regardless-reference-text"],
      ["ask_past_weather", "past-weather-search"],
      ["search_weather_log", "weather-log-list"],
      ["search_trails", "trail-report-list"],
      ["search_aurora", "aurora-sighting-list"],
      ["search_report_art", "report-art-list"],
      ["backtest_forecast_trust", "forecast-trust-backtest"],
      ["search_custom_reports", "custom-report-list"],
      ["draft_weather_record", "weather-record-draft"],
    ]);
    expect(agentMvpTools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true);
  });
  it("validates a draft and returns the normal save schema, without connecting to the database", async () => {
    const db = new Database("postgres://not-used@127.0.0.1:1/not_used");
    try {
      const result = await runAgentMvpTool(db, { tool: "draft_weather_record", input: draftInput });
      expect(result).toMatchObject({
        version: 1,
        view: "weather-record-draft",
        data: { requiresConfirmation: true, draft: { hairLength: "Long", measurements: { temperatureC: 0 } } },
      });
      if (result.view !== "weather-record-draft") throw new Error("Expected weather draft");
      expect(parseEntry(result.data.draft)).toMatchObject({ validAt: "2025-03-12T12:03:00.000Z", notes: "" });
      await expect(
        runAgentMvpTool(db, { tool: "draft_weather_record", input: { ...draftInput, kind: "forecast", hairLength: undefined } }),
      ).rejects.toThrow("future time");
    } finally {
      await db.close();
    }
  });
  it("shares the built-in interpreter over the external tool without requiring a model or private records", async () => {
    const db = new Database("postgres://not-used@127.0.0.1:1/not_used");
    try {
      const result = await runAgentMvpTool(db, { tool: "ask_past_weather", input: { ...place, question: "temperature today" } });
      expect(result).toMatchObject({ view: "past-weather-search", data: { status: "clarify", parser: "local" } });
      await expect(
        runAgentMvpTool(db, { tool: "ask_past_weather", input: { ...place, question: "wind yesterday", model: "other" } }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        runAgentMvpTool(db, { tool: "ask_past_weather", input: { ...place, question: "wind yesterday", useCloudParser: "true" } }),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      await db.close();
    }
  });
  it("rejects arbitrary tools and malformed inputs before DB access", async () => {
    const db = new Database("postgres://not-used@127.0.0.1:1/not_used");
    try {
      await expect(runAgentMvpTool(db, { tool: "sql", input: { query: "DELETE FROM personal_weather_entries" } })).rejects.toMatchObject({
        status: 400,
      });
      await expect(runAgentMvpTool(db, { tool: "search_trails", input: { path: "file" } })).rejects.toMatchObject({ status: 400 });
      await expect(runAgentMvpTool(db, { tool: "draft_weather_record", input: { ...draftInput, id: randomUUID() } })).rejects.toThrow(
        "assigns",
      );
      await expect(
        runAgentMvpTool(db, { tool: "draft_weather_record", input: { ...draftInput, measurements: { temperatureC: "0" } } }),
      ).rejects.toThrow("range");
    } finally {
      await db.close();
    }
  });
});

const dbUrl = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!dbUrl)("agent tools using the local archive", () => {
  it("reads all three domains, returns safe evidence, and leaves drafts unwritten", async () => {
    const db = new Database(dbUrl ?? "");
    const uniqueSport = "svc-trail-" + randomUUID();
    try {
      const proposal = await runAgentMvpTool(db, { tool: "draft_weather_record", input: draftInput });
      if (proposal.view !== "weather-record-draft") throw new Error("Expected weather draft");
      const hidden = await runAgentMvpTool(db, { tool: "search_weather_log", input: day });
      expect(hidden).toMatchObject({ view: "weather-log-list", data: { entries: [], truncated: false } });
      const committed = await savePersonalWeather(db, {
        ...proposal.data.draft,
        lakeIce: { spots: [{ label: "North shore", thicknessCm: 2, latitude: 0, longitude: 0 }] },
      });
      const trail = await saveSportsReport(db, {
        id: randomUUID(),
        sport: uniqueSport,
        name: "Evening Loop",
        kind: "condition",
        occurredAt: "2025-03-12T06:00:00Z",
        notes: "x".repeat(400),
        point: { latitude: 22, longitude: 34 },
        crowds: { trail: "quiet", parking: "plenty" },
      });
      const aurora = await saveAuroraObservation(db, {
        id: randomUUID(),
        ...place,
        sighting: "not-seen",
        observedAt: "2025-03-12T03:04:00Z",
      });
      const [weather, trails, sightings] = await Promise.all([
        runAgentMvpTool(db, { tool: "search_weather_log", input: day }),
        runAgentMvpTool(db, { tool: "search_trails", input: { sport: uniqueSport } }),
        runAgentMvpTool(db, { tool: "search_aurora", input: day }),
      ]);
      if (weather.view !== "weather-log-list" || trails.view !== "trail-report-list" || sightings.view !== "aurora-sighting-list")
        throw new Error("Wrong view");
      expect(weather.data.entries).toMatchObject([
        {
          id: committed.id,
          kind: "observation",
          measurements: { temperatureC: 0 },
          lakeIce: { spotCount: 1, spots: [{ label: "North shore", thicknessCm: 2 }] },
        },
      ]);
      expect(weather.data.entries[0]?.lakeIce?.spots?.[0]).not.toHaveProperty("latitude");
      expect(trails.data.reports).toMatchObject([
        { id: trail.id, notes: "x".repeat(299) + "…", crowds: { trail: "quiet", parking: "plenty" } },
      ]);
      expect(trails.data.reports[0]).not.toHaveProperty("point");
      expect(sightings.data.observations).toMatchObject([{ id: aurora.id, sighting: "not-seen" }]);
    } finally {
      await db.close();
    }
  });
});
