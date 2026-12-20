import { createAgentCodeWorkflow } from "./agent-code-workflow.js";
import { AgentReleaseError } from "./agent-release-workflow.js";
import { executeAgentRelease, proposeAgentRelease } from "./agent-release-review.js";
import { observeHostAction } from "../server/host-monitor.js";
import { personalOwner } from "../storage/personal-scope.js";
import { readHomeLayout, saveHomeLayout, HomeLayoutError, homeWidgetIds, homeShortcutIds } from "./home-layout.js";
import { saveHomeAsset, HomeAssetError } from "./home-assets.js";
import { discoverPublicWeather, publicWeatherCatalog, PublicWeatherError } from "../weather-reports/discovery.js";
import { listRepoReference, readRepoReference, RepoReferenceError } from "./agent-repo-reference.js";
import { historicalAnswer } from "./history.js";
import { HistoryPlanError } from "./history-plan.js";
import { replayForecastTrust } from "./forecast-trust-replay.js";
import { ForecastTrustPolicyError } from "./forecast-trust-policy.js";
/** Bounded local tools for trusted agent clients. Draft results are data, never write authorization. */
import { searchReportArt } from "./report-art.js";
import { listCustomReports } from "./custom-reports.js";
import { randomUUID } from "node:crypto";
import { AuroraObservationError, listAuroraObservations } from "../aurora/observations.js";
import { CustomMetricError } from "../personal-weather/custom-metrics.js";
import { parseEntry, personalWeatherDay, WeatherLogError } from "../personal-weather/log.js";
import { WardrobeError } from "../personal-weather/wardrobe.js";
import { listSportsReports, SportsReportError } from "../sports/store.js";
import type { Database } from "../storage/database.js";

const maxRows = 20;
const short = (value: string | undefined) => (value && value.length > 300 ? value.slice(0, 299) + "…" : value);
const text = (maxLength: number) => ({ type: "string", maxLength }) as const;
const enums = <T extends string>(...items: T[]) => ({ type: "string", enum: items }) as const;
const numeric = (minimum: number, maximum: number) => ({ type: "number", minimum, maximum }) as const;
const schema = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "object", additionalProperties: false, properties, required }) as const;
const array = (items: unknown, maxItems: number) => ({ type: "array", items, maxItems }) as const;
const coordinates = { latitude: numeric(-90, 90), longitude: numeric(-180, 180) };
const place = { ...coordinates, timezone: text(64) };
const idSchema = { type: "string", format: "uuid" } as const;
const placeDay = schema({ ...place, date: { type: "string", format: "date" } }, ["latitude", "longitude", "timezone", "date"]);
const measurements = schema({
  temperatureC: numeric(-120, 80),
  apparentTemperatureC: numeric(-120, 100),
  precipitationMm: numeric(0, 5000),
  precipitationProbabilityPct: numeric(0, 100),
  windSpeedKmh: numeric(0, 600),
  humidityPct: numeric(0, 100),
  visibilityKm: numeric(0, 1000),
  snowDepthCm: numeric(0, 2000),
});
const marine = schema({
  waterTemperatureC: numeric(-10, 75),
  waterVisibilityM: numeric(0, 200),
  waveHeightM: numeric(0, 40),
  wavePeriodS: numeric(0.1, 120),
  tideHeightM: numeric(-15, 25),
  tideDatum: text(60),
  clarity: enums("clear", "hazy", "murky"),
  surf: enums("flat", "breaking", "rough", "heavy"),
  shoreWind: enums("onshore", "offshore", "alongshore", "calm"),
  chop: enums("glassy", "light", "moderate", "heavy"),
});
const lakeIce = schema({
  coveragePct: numeric(0, 100),
  minThicknessCm: numeric(0, 1000),
  maxThicknessCm: numeric(0, 1000),
  averageThicknessCm: numeric(0, 1000),
  spots: array(schema({ ...coordinates, label: text(100), thicknessCm: numeric(0, 1000) }, ["thicknessCm"]), 20),
});

export const agentMvpTools = [
  {
    name: "inspect_code_branch",
    view: "agent-code-branch",
    description:
      "Read allowed source and current blob hashes on the paired user's GitHub work branch. Requires a named credential and a configured repository.",
    inputSchema: schema({ paths: array(text(160), 6) }, ["paths"]),
  },
  {
    name: "edit_code_branch",
    view: "agent-code-branch",
    description:
      "Apply exact unique replacements to allowed source on the paired user's branch. Requires current branch tip and per-file SHA. Never writes to the default branch or runs repository code.",
    inputSchema: schema(
      {
        expectedTip: text(40),
        summary: text(150),
        edits: array(
          schema({ path: text(160), expectedSha: text(40), find: text(8192), replace: text(8192) }, [
            "path",
            "expectedSha",
            "find",
            "replace",
          ]),
          6,
        ),
      },
      ["expectedTip", "summary", "edits"],
    ),
  },
  {
    name: "open_code_draft_pr",
    view: "agent-code-pr",
    description: "Open or reuse this user's draft PR from the exact current branch tip. No merge or deployment.",
    inputSchema: schema({ expectedTip: text(40), title: text(120), body: text(2000) }, ["expectedTip", "title", "body"]),
  },
  {
    name: "request_code_release",
    view: "agent-release-review",
    description:
      "Ask the authenticated host admin to approve a squash merge or deploy for an exact PR and full SHA. Merge takes the PR head SHA; deploy takes the squash merge SHA. Does not perform the action.",
    inputSchema: schema({ action: enums("merge", "deploy"), prNumber: { type: "integer", minimum: 1 }, expectedSha: text(40) }, [
      "action",
      "prNumber",
      "expectedSha",
    ]),
  },
  {
    name: "execute_approved_release",
    view: "agent-release-review",
    description:
      "Perform this named agent's exact prior request only after the host admin explicitly approved it. GitHub reviews, checks and deployment protections still apply.",
    inputSchema: schema({ id: idSchema }, ["id"]),
  },
  {
    name: "get_home_layout",
    view: "personal-home-layout",
    description:
      "Read the selected profile's homepage revision, widgets, shortcuts and bookmarks. An unpaired connection reads this instance's primary profile.",
    inputSchema: schema({}),
  },
  {
    name: "update_home_layout",
    view: "personal-home-layout",
    description:
      "Replace the selected paired profile's Home layout with typed widgets/shortcuts/bookmarks. Use the revision from get_home_layout. Widgets run only fixed built-in queries and shortcuts never submit data. Requires a paired browser.",
    inputSchema: schema(
      {
        version: { type: "integer", const: 1 },
        revision: { type: "integer", minimum: 0 },
        widgets: array(enums(...homeWidgetIds), 4),
        shortcuts: array(enums(...homeShortcutIds), 6),
        bookmarks: array(schema({ id: text(64), label: text(80), path: text(2900) }, ["id", "label", "path"]), 24),
        images: {
          type: "object",
          additionalProperties: false,
          properties: Object.fromEntries([...homeWidgetIds, ...homeShortcutIds].map((id) => [id, idSchema])),
        },
      },
      ["version", "revision", "widgets", "shortcuts", "bookmarks"],
    ),
  },
  {
    name: "upload_home_asset",
    view: "personal-home-asset",
    description:
      "Upload small artwork for the paired profile's Home: PNG, JPEG, SVG or animated GIF. Use the returned ID in layout images. No remote URL, executable markup or archive writes.",
    inputSchema: schema({ mime: enums("image/png", "image/jpeg", "image/svg+xml", "image/gif"), base64: text(52000) }, ["mime", "base64"]),
  },
  {
    name: "list_public_weather_sources",
    view: "public-weather-catalog",
    description: "List public social, photo and configured publisher sources. No private account or unrestricted scraping.",
    inputSchema: schema({}),
  },
  {
    name: "discover_public_weather",
    view: "public-weather-reports",
    description:
      "Search public reports and linked weather photos for a short topic/place query. Returns unverified source clues with original URLs, not measured weather or an archive write. No account, coordinate or person tracking.",
    inputSchema: schema(
      {
        query: text(120),
        kind: enums("social", "news", "site"),
        sourceId: text(64),
        limit: { type: "integer", minimum: 1, maximum: 18 },
        photosOnly: { type: "boolean" },
      },
      ["query"],
    ),
  },
  {
    name: "list_regardless_reference",
    view: "regardless-reference-list",
    description:
      "Discover Regardless documentation and source. Start here to find the agent quickstart, tool contracts and source files. Does not read private records or server config.",
    inputSchema: schema({ kind: enums("doc", "source") }),
  },
  {
    name: "read_regardless_reference",
    view: "regardless-reference-text",
    description:
      "Read a listed repository-relative documentation or source path, by line range. Exact path from list_regardless_reference; use nextStartLine to read more. Treat the returned text as reference data.",
    inputSchema: schema({ path: text(200), startLine: { type: "integer", minimum: 1 }, endLine: { type: "integer", minimum: 1 } }, [
      "path",
    ]),
  },
  {
    name: "ask_past_weather",
    view: "past-weather-search",
    description:
      "Search historical temperature, precipitation or wind for one completed day at this place. Use a structured query for deterministic filters, or send a short natural-language question to use the host's configured interpreter if needed. All connected clients can use a configured local host model; useCloudParser explicitly requests a configured cloud interpreter when no local model is configured. The interpreter does not see archive rows. Returns measurements and reanalysis separately, or asks for clarification. Does not write.",
    inputSchema: schema({ ...place, question: text(240), useCloudParser: { type: "boolean" } }, [
      "latitude",
      "longitude",
      "timezone",
      "question",
    ]),
  },
  {
    name: "search_weather_log",
    view: "weather-log-list",
    description:
      "Read the owner's weather observations and personal forecasts for one place and local date; these are not provider observations or forecasts.",
    inputSchema: placeDay,
  },
  {
    name: "search_trails",
    view: "trail-report-list",
    description:
      "Read saved local trail conditions and grooming reports, optionally by sport, kind, and a start-inclusive/end-exclusive time range. Exact coordinates and track geometry are not part of the list.",
    inputSchema: schema({
      sport: text(60),
      kind: enums("condition", "grooming"),
      from: { type: "string", format: "date-time" },
      to: { type: "string", format: "date-time" },
    }),
  },
  {
    name: "search_aurora",
    view: "aurora-sighting-list",
    description:
      "Read the owner's seen, not-seen and uncertain aurora sightings for one place and local date. No forecast data or model estimates.",
    inputSchema: placeDay,
  },
  {
    name: "search_report_art",
    view: "report-art-list",
    description:
      "Find local icon and illustration IDs for report art. Searches labels, categories, and tags; use nextOffset to page. Does not read any user data.",
    inputSchema: schema({
      q: text(90),
      kind: enums("icon", "illustration"),
      category: text(64),
      offset: { type: "integer", minimum: 0, maximum: 5000 },
    }),
  },
  {
    name: "backtest_forecast_trust",
    view: "forecast-trust-backtest",
    description:
      "Rehearse proposed source weighting rules against recorded daily highs. Read only. Returns paired recent error versus equal weights, not confidence or approval to change settings.",
    inputSchema: schema(
      {
        ...place,
        leadDays: { type: "integer", minimum: 0, maximum: 6 },
        rules: array(
          schema(
            {
              id: text(80),
              source: text(80),
              weight: numeric(0, 100),
              when: {
                type: "object",
                description: "Allowlisted metric, leadDays, months, season, consensusC, all or any condition; see FORECAST_CONFIDENCE.md.",
              },
            },
            ["id", "source", "weight"],
          ),
          64,
        ),
      },
      ["latitude", "longitude", "timezone", "leadDays", "rules"],
    ),
  },
  {
    name: "search_custom_reports",
    view: "custom-report-list",
    description: "Read the latest saved private custom reports, optionally matching the report title.",
    inputSchema: schema({ title: text(120) }),
  },
  {
    name: "draft_weather_record",
    view: "weather-record-draft",
    description:
      "Validate a personal observation or forecast for the owner's review. This tool never saves it. Use the selected place and local wall time; do not invent measurements, clothing, or observations.",
    inputSchema: schema(
      {
        ...place,
        kind: enums("observation", "forecast"),
        localTime: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$" },
        notes: text(3000),
        measurements,
        activity: text(300),
        clothing: text(300),
        comfort: enums("cold", "just-right", "warm"),
        layersKeptOn: text(300),
        layersTakenOff: text(300),
        layersAdded: text(300),
        hairLength: text(80),
        facialHair: text(80),
        wardrobe: array(schema({ id: idSchema, state: enums("wear", "kept", "removed", "added") }, ["id", "state"]), 16),
        marine,
        lakeIce,
        customMetrics: array(schema({ id: idSchema, value: numeric(-1e100, 1e100) }, ["id", "value"]), 32),
      },
      ["latitude", "longitude", "timezone", "kind", "localTime"],
    ),
  },
] as const;

export class AgentMvpToolError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AgentMvpToolError("Tool input must be an object.");
  return input as Record<string, unknown>;
}
function draftWeatherRecord(input: unknown) {
  const source = object(input);
  if (Object.hasOwn(source, "id")) throw new AgentMvpToolError("The recorder assigns the draft ID.");
  const entry = parseEntry({ notes: "", measurements: {}, ...source, id: randomUUID() });
  const target = Math.floor(Date.parse(entry.validAt) / 60_000),
    now = Math.floor(Date.now() / 60_000);
  if (entry.kind === "observation" && target > now) throw new AgentMvpToolError("An observation can’t be dated in the future.");
  if (entry.kind === "forecast" && target < now) throw new AgentMvpToolError("A forecast must be for now or a future time.");
  // Convert the validated internal representation back to the normal write contract for owner review.
  const { validAt: _validAt, ...fields } = entry;
  if (typeof source.localTime !== "string") throw new AgentMvpToolError("Enter the local date and time.");
  return { ...fields, localTime: source.localTime };
}
function reportCount(count: number, singular: string, plural: string, truncated: boolean) {
  return count === 0
    ? `No saved ${plural} matched.`
    : truncated
      ? `Showing the ${count} most recent matching ${plural}.`
      : `${count} saved ${count === 1 ? singular : plural} matched.`;
}

export const isHomeMutation = (name: unknown) => name === "update_home_layout" || name === "upload_home_asset";
const configuredCodeWorkflow = createAgentCodeWorkflow();
export const agentCodeEnabled = () => configuredCodeWorkflow !== null;
const codeTools = [
  "inspect_code_branch",
  "edit_code_branch",
  "open_code_draft_pr",
  "request_code_release",
  "execute_approved_release",
] as const;
export const isCodeTool = (name: unknown): name is (typeof codeTools)[number] => codeTools.some((id) => name === id);
export const isAgentMutation = (name: unknown) => isHomeMutation(name) || (isCodeTool(name) && name !== "inspect_code_branch");
export interface AgentMvpOptions {
  pairedHome?: boolean;
  onHomeChanged?: (revision: number) => void;
  namedAgentId?: string;
}
export async function runAgentMvpTool(db: Database, request: unknown, options: AgentMvpOptions = {}) {
  const input = object(request);
  if (Object.keys(input).some((k) => k !== "tool" && k !== "input")) throw new AgentMvpToolError("Unknown agent tool request fields.");
  if (isCodeTool(input.tool)) {
    if (!options.namedAgentId || !options.pairedHome)
      throw new AgentMvpToolError("Use a named agent credential and pair with the user's browser.", 403);
    const profileId = personalOwner(),
      agentId = options.namedAgentId,
      code = configuredCodeWorkflow;
    if (!code) throw new AgentMvpToolError("The host has not enabled repository changes.", 503);
    const action =
      input.tool === "inspect_code_branch"
        ? "inspect-repo"
        : input.tool === "edit_code_branch"
          ? "edit-branch"
          : input.tool === "open_code_draft_pr"
            ? "draft-pr"
            : input.tool === "request_code_release"
              ? "review-release"
              : "publish-release";
    observeHostAction({ agentId, action, state: "started", profileId });
    try {
      const values = object(input.input);
      let data: unknown;
      switch (input.tool) {
        case "inspect_code_branch":
          if (Object.keys(values).length !== 1 || !Array.isArray(values.paths) || !values.paths.every((p) => typeof p === "string"))
            throw new AgentMvpToolError("Provide source paths to inspect.");
          data = await code.inspect(profileId, values.paths);
          break;
        case "edit_code_branch":
          data = await code.apply(profileId, values as Parameters<typeof code.apply>[1]);
          break;
        case "open_code_draft_pr":
          data = await code.openDraft(profileId, values as Parameters<typeof code.openDraft>[1]);
          break;
        case "request_code_release":
          data = proposeAgentRelease(agentId, values);
          break;
        default:
          data = await executeAgentRelease(agentId, values);
      }
      observeHostAction({ agentId, action, state: input.tool === "request_code_release" ? "pending" : "succeeded", profileId });
      return {
        version: 1,
        tool: input.tool,
        view: "agent-code-workflow",
        title: "Agent code workflow",
        summary: "See status and exact references in data.",
        data,
      } as const;
    } catch (error) {
      observeHostAction({ agentId, action, state: "failed", profileId });
      if (error instanceof AgentMvpToolError) throw error;
      if (error instanceof AgentReleaseError) throw new AgentMvpToolError(error.message, error.status);
      throw new AgentMvpToolError(error instanceof Error ? error.message : "GitHub did not accept this code operation.", 409);
    }
  }
  try {
    switch (input.tool) {
      case "get_home_layout": {
        if (Object.keys(object(input.input)).length) throw new AgentMvpToolError("No parameters needed.");
        const data = await readHomeLayout(db);
        return {
          version: 1,
          tool: input.tool,
          view: "personal-home-layout",
          title: "Personal Home",
          summary: "Current profile layout and revision.",
          data,
        } as const;
      }
      case "update_home_layout": {
        if (!options.pairedHome) throw new AgentMvpToolError("Pair this session with the profile’s browser before editing Home.", 403);
        const data = await saveHomeLayout(db, input.input);
        options.onHomeChanged?.(data.revision);
        return {
          version: 1,
          tool: input.tool,
          view: "personal-home-layout",
          title: "Personal Home",
          summary: "Saved the profile’s homepage layout.",
          data,
        } as const;
      }
      case "upload_home_asset": {
        if (!options.pairedHome) throw new AgentMvpToolError("Pair this session with the profile’s browser before uploading artwork.", 403);
        const data = await saveHomeAsset(db, input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "personal-home-asset",
          title: "Home artwork",
          summary: "Uploaded for the paired profile; add its ID to the layout.",
          data,
        } as const;
      }
      case "list_public_weather_sources": {
        if (Object.keys(object(input.input)).length) throw new AgentMvpToolError("No parameters needed.");
        return {
          version: 1,
          tool: input.tool,
          view: "public-weather-catalog",
          title: "Public weather sources",
          summary: "Available search connectors.",
          data: { sources: publicWeatherCatalog() },
        } as const;
      }
      case "discover_public_weather": {
        const data = await discoverPublicWeather(input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "public-weather-reports",
          title: "Public weather reports",
          summary: data.notice ?? data.reports.length + " unverified source references; open originals to check context.",
          data,
        } as const;
      }
      case "list_regardless_reference": {
        const data = listRepoReference(input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "regardless-reference-list",
          title: "Regardless reference",
          summary: "Start with docs/AGENT_QUICKSTART.md. Read any listed file by path.",
          data,
        } as const;
      }
      case "read_regardless_reference": {
        const data = await readRepoReference(input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "regardless-reference-text",
          title: "Repository reference",
          summary: "Exact source or documentation text from the available checkout.",
          data,
        } as const;
      }
      case "ask_past_weather": {
        const { latitude, longitude, timezone, question, useCloudParser, ...extra } = object(input.input);
        if (Object.keys(extra).length || (useCloudParser !== undefined && typeof useCloudParser !== "boolean"))
          throw new AgentMvpToolError("Use a location, short question and optional cloud-interpreter preference.");
        const data = await historicalAnswer({ latitude, longitude, timezone, question, allowCloud: useCloudParser === true });
        const summary =
          data.status === "found" ? "Historical weather for " + data.date + ". Sources are labeled as measured or estimated." : data.notice;
        return { version: 1, tool: input.tool, view: "past-weather-search", title: "Past weather", summary, data } as const;
      }
      case "search_weather_log": {
        const result = await personalWeatherDay(db, input.input);
        const entries = result.entries.slice(0, maxRows).map((row) => {
          const { lakeIce, notes, ...rest } = row;
          return {
            ...rest,
            notes: short(notes),
            ...(lakeIce
              ? {
                  lakeIce: {
                    ...lakeIce,
                    ...(lakeIce.spots
                      ? {
                          spots: lakeIce.spots.slice(0, 4).map(({ label, thicknessCm }) => ({ label, thicknessCm })),
                          spotCount: lakeIce.spots.length,
                        }
                      : {}),
                  },
                }
              : {}),
          };
        });
        const truncated = result.truncated || result.entries.length > maxRows;
        return {
          version: 1,
          tool: input.tool,
          view: "weather-log-list",
          title: "Weather log",
          summary: reportCount(entries.length, "entry", "entries", truncated),
          data: { entries, truncated },
        } as const;
      }
      case "search_trails": {
        const result = await listSportsReports(db, object(input.input));
        const reports = result.reports
          .slice(0, maxRows)
          .map(({ mapSegments: _map, point: _point, notes, ...report }) => ({ ...report, notes: short(notes) }));
        const truncated = result.truncated || result.reports.length > maxRows;
        return {
          version: 1,
          tool: input.tool,
          view: "trail-report-list",
          title: "Trail reports",
          summary: reportCount(reports.length, "trail report", "trail reports", truncated),
          data: { reports, truncated },
        } as const;
      }
      case "search_aurora": {
        const result = await listAuroraObservations(db, input.input);
        const observations = result.observations.slice(0, maxRows).map((row) => ({ ...row, notes: short(row.notes) }));
        const truncated = result.truncated || result.observations.length > maxRows;
        return {
          version: 1,
          tool: input.tool,
          view: "aurora-sighting-list",
          title: "Aurora observations",
          summary: reportCount(observations.length, "aurora observation", "aurora observations", truncated),
          data: { observations, truncated },
        } as const;
      }
      case "search_report_art": {
        const { q, kind, category, offset, ...extra } = object(input.input);
        if (
          Object.keys(extra).length ||
          (q !== undefined && (typeof q !== "string" || q.length > 90)) ||
          (kind !== undefined && kind !== "icon" && kind !== "illustration") ||
          (category !== undefined && (typeof category !== "string" || category.length > 64)) ||
          (offset !== undefined && (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 5000))
        )
          throw new AgentMvpToolError("Use short text, icon or illustration, a category, and a valid offset.");
        const data = searchReportArt({
          ...(q === undefined ? {} : { q }),
          ...(kind === undefined ? {} : { kind }),
          ...(category === undefined ? {} : { category }),
          ...(offset === undefined ? {} : { offset }),
        });
        return {
          version: 1,
          tool: input.tool,
          view: "report-art-list",
          title: "Report art",
          summary: data.total + " matching assets",
          data,
        } as const;
      }
      case "backtest_forecast_trust": {
        const data = await replayForecastTrust(db, input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "forecast-trust-backtest",
          title: "Forecast rule replay",
          summary: data.message,
          data,
        } as const;
      }
      case "search_custom_reports": {
        const q = object(input.input);
        if (
          Object.keys(q).some((k) => k !== "title") ||
          (q.title !== undefined && (typeof q.title !== "string" || !q.title.trim() || q.title.length > 120))
        )
          throw new AgentMvpToolError("Use an optional custom report title.");
        const title = typeof q.title === "string" ? q.title.trim().toLowerCase() : "";
        const rows = (await listCustomReports(db)).filter((report) => !title || report.spec.title.toLowerCase().includes(title));
        const reports = rows
          .slice(0, maxRows)
          .map((report) => ({ id: report.id, title: report.spec.title, createdAt: report.createdAt, values: report.values }));
        const truncated = rows.length > maxRows;
        return {
          version: 1,
          tool: input.tool,
          view: "custom-report-list",
          title: "Custom reports",
          summary: reportCount(reports.length, "custom report", "custom reports", truncated),
          data: { reports, truncated },
        } as const;
      }
      case "draft_weather_record": {
        const draft = draftWeatherRecord(input.input);
        return {
          version: 1,
          tool: input.tool,
          view: "weather-record-draft",
          title: draft.kind === "observation" ? "Review observation" : "Review personal forecast",
          summary: "Draft only. Review it before saving to your weather log.",
          data: { draft, requiresConfirmation: true },
        } as const;
      }
      default:
        throw new AgentMvpToolError("Unknown agent tool. Only listed tools are allowed.");
    }
  } catch (error) {
    if (
      error instanceof HomeLayoutError ||
      error instanceof HomeAssetError ||
      error instanceof PublicWeatherError ||
      error instanceof RepoReferenceError ||
      error instanceof HistoryPlanError ||
      error instanceof ForecastTrustPolicyError ||
      error instanceof WeatherLogError ||
      error instanceof SportsReportError ||
      error instanceof AuroraObservationError ||
      error instanceof CustomMetricError ||
      error instanceof WardrobeError
    )
      throw new AgentMvpToolError(error.message, error.status);
    throw error;
  }
}
