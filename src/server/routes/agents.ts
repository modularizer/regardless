/** Agent tools, MCP and the outfit bot. */
import { authorizeBrowserView, BoardError, isBrowserViewBoard, publishBoard, publishBoardDraft, publishBrowserView } from "../../answer-tools/agent-board.js";
import { agentConversationGuidance } from "../../answer-tools/agent-conversation.js";
import { authenticateAgent } from "../../answer-tools/agent-identity.js";
import { runHostCheckout } from "../../answer-tools/host-claude-bridge.js";
import { isLocalAiRequest } from "../installed-ai-routes.js";
import { agentCodeEnabled, agentMvpTools } from "../../answer-tools/agent-mvp.js";
import {
  approveAgentDefinition,
  listAgentRegistry,
  registerAgentDefinition,
  runAgentDefinition,
} from "../../answer-tools/agent-registry.js";
import { agentDeploymentEnabled, agentReleaseEnabled } from "../../answer-tools/agent-release-workflow.js";
import { appearanceCatalog } from "../../answer-tools/appearance.js";
import { outfitBotGrant } from "../../answer-tools/bot-outfit-auth.js";
import { OutfitBotConversation, OutfitBotError } from "../../answer-tools/bot-outfits.js";
import { componentTypes } from "../../answer-tools/component-library.js";
import { hostWeatherModelEnabled } from "../../answer-tools/history-plan.js";
import { HouseholdObservationError } from "../../answer-tools/household-observation.js";
import { handleMcpRequest } from "../../answer-tools/mcp-bridge.js";
import { ObservationPlanError } from "../../answer-tools/observation-plan.js";
import { builtInReportArt, reportArtCatalog } from "../../answer-tools/report-art.js";
import { WeatherLogError } from "../../personal-weather/log.js";
import { HouseholdError } from "../../storage/household.js";
import { localDatabase } from "../../webcams/archive.js";
import {
  type AgentRequest,
  agentAccess,
  agentToken,
  canUseAgentTool,
  globalAgent,
  hasPairedHome,
  homeAgentOptions,
  observedAgentTool,
  useBoardProfile,
} from "../agent-session.js";
import { sensorError } from "../http-errors.js";
import type { LogResponse, McpResponse, HttpApp, LocalAdminRequest } from "../http-types.js";
import { localWrite, sensorDb, sensorGet, sensorPost } from "../http.js";

const agentCatalog = {
  version: 1,
  tools: agentMvpTools,
  screen: {
    endpoint: "/agentBoardPublish",
    blocks: componentTypes,
    requiresBoardKey: true,
    reportArt: {
      version: reportArtCatalog.version,
      iconCount: reportArtCatalog.icons.length,
      illustrationCount: reportArtCatalog.illustrations.length,
      searchTool: "search_report_art",
      icons: builtInReportArt.icons,
      illustrations: builtInReportArt.illustrations,
    },
  },
  render: {
    endpoint: "/agentVisual",
    methods: ["GET", "POST"],
    formats: ["svg", "png", "gif", "mp4"],
    targets: ["weather", "component", "view", "board"],
    components: componentTypes,
    catalog: "/componentCatalog",
    width: [320, 960],
    getQuery: {
      component: "Component type",
      props: "URL-encoded JSON object for the component",
      view: "URL-encoded BoardDisplay",
      boardId: "Paired board ID; use the board key header",
      block: "Zero-based block index from the board",
      condition: "Standalone weather illustration",
      theme: "Preset ID or URL-encoded JSON theme",
      width: "Pixels",
      format: "svg, png, gif or mp4",
    },
    output: "Standalone visual bytes",
    themes: appearanceCatalog,
    overrideField: "visual.theme",
  },
  registry: {
    endpoint: "/agentTool",
    operations: ["list_definitions", "register_definition", "run_definition"],
    notes: "Registration is a draft until the dashboard owner approves it.",
  },
};

const outfitBot = new OutfitBotConversation();
const checkoutAvailable=()=>process.env.NODE_ENV==="development" &&
  /^\d{1,5}:[a-f0-9]{64}$/.test(process.env.REGARDLESS_CLAUDE_ASK_BRIDGE??"");

function checkoutPeer(req: AgentRequest & LocalAdminRequest) {
  return isLocalAiRequest(req) && req.headers.origin===undefined &&
    !Object.keys(req.headers).some(name=>["forwarded","via","x-real-ip","true-client-ip"].includes(name) ||
      name.startsWith("x-forwarded-") || name.startsWith("cf-"));
}
function parseCheckoutRequest(body: unknown): {action:"list" | "read" | "edit";input:object} | null {
  if(!body || typeof body!=="object" || Array.isArray(body) || Object.keys(body).length!==2 ||
    !("action" in body) || !("input" in body) || !body.input || typeof body.input!=="object" || Array.isArray(body.input) ||
    (body.action!=="list" && body.action!=="read" && body.action!=="edit"))
    return null;
  const allowed=body.action==="list" ? ["prefix"] : body.action==="read" ? ["path","offset"] : ["path","revision","before","after"];
  if(Object.keys(body.input).some(key=>!allowed.includes(key)))return null;
  return {action:body.action,input:body.input};
}

export function mountAgentRoutes(app: HttpApp): void {
  sensorGet(app, "agentDefinitions", (db) => listAgentRegistry(db, { includeDrafts: true }));
  sensorPost(app, "approveAgentDefinition", approveAgentDefinition);
  // Gateway requests have already passed its remote password guard. The
  // app only accepts a direct loopback hop, a code-scoped named credential,
  // and a live paired board; forwarded IP/Host values never establish trust.
  app.post("/agentCheckout", async (req: AgentRequest & LocalAdminRequest, res: LogResponse) => {
    if(!localWrite(req,res))return;
    if(!checkoutPeer(req))return res.status(403).json({status:"local-hop-required"});
    const identity=authenticateAgent(req.headers.authorization);
    if(identity?.kind!=="named" || identity.codeEdit!==true || !hasPairedHome(req))
      return res.status(403).json({status:"paired-code-credential-required"});
    if(!checkoutAvailable())return res.status(503).json({status:"dev-checkout-disabled"});
    const request=parseCheckoutRequest(req.body);
    if(!request)return res.status(400).json({status:"invalid-checkout-request"});
    try { res.json(await runHostCheckout(request.action,request.input)); }
    catch { res.status(503).json({status:"dev-checkout-unavailable"}); }
  });
  app.get("/agentCapabilities", (req: AgentRequest, res: LogResponse) => {
    if (agentAccess(req, res, req.headers["x-regardless-board-id"]))
      res.json({
        ...agentCatalog,
        conversationGuidance: agentConversationGuidance,
        tools: agentCatalog.tools.filter((tool) =>
          canUseAgentTool(tool.name, hasPairedHome(req), authenticateAgent(req.headers.authorization)?.kind === "named"),
        ),
        codeWorkflow: { enabled: agentCodeEnabled(), protectedMerge: agentReleaseEnabled(), protectedDeploy: agentDeploymentEnabled() },

        ...(checkoutAvailable() && authenticateAgent(req.headers.authorization)?.codeEdit===true && hasPairedHome(req)
          ? {checkout:{endpoint:"/agentCheckout",actions:["list","read","edit"],paired:true}} : {}),
        reference: { quickstart: "docs/AGENT_QUICKSTART.md", listTool: "list_regardless_reference", readTool: "read_regardless_reference" },
        historySearch: { tool: "ask_past_weather", localModelConfigured: hostWeatherModelEnabled() },
        weatherReports: { searchTool: "discover_public_weather", catalogTool: "list_public_weather_sources", browserReview: true },
      });
  });
  app.post("/agentTool", async (req: AgentRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const body: Record<string, unknown> = req.body && typeof req.body === "object" ? Object.fromEntries(Object.entries(req.body)) : {};
    if (!agentAccess(req, res, body.boardId)) return;
    const db = sensorDb(res);
    if (!db) return;
    try {
      if (body.tool === "list_definitions") {
        res.json(await listAgentRegistry(db));
        return;
      }
      if (body.tool === "register_definition") {
        res.status(201).json(await registerAgentDefinition(db, body.input));
        return;
      }
      if (body.tool === "run_definition") {
        const result = await useBoardProfile(body.boardId, req, () => runAgentDefinition(db, body.input));
        if (body.boardId && result.display) publishBoard(body.boardId, agentToken(req), result.display);
        res.json(result);
        return;
      }
      const result = await useBoardProfile(body.boardId, req, () =>
        observedAgentTool(db, { tool: body.tool, input: body.input }, req, body.boardId),
      );
      if (body.boardId && result.view === "weather-record-draft") publishBoardDraft(body.boardId, agentToken(req), result.data.draft);
      res.json(result);
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/botOutfits", async (req: AgentRequest, res: McpResponse) => {
    res.setHeader("Cache-Control", "no-store");
    const grant = outfitBotGrant(req.headers.authorization);
    if (req.headers.origin !== undefined || !grant) {
      res.status(403).json({ error: "Outfit bot access is not enabled or authorized." });
      return;
    }
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "")) {
      res.status(403).json({ error: "Use the trusted local agent gateway." });
      return;
    }
    if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      res.status(415).json({ error: "Expected JSON." });
      return;
    }
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Local archive is not enabled." });
      return;
    }
    try {
      res.status(200).json(await outfitBot.handle(db, grant, req.body));
    } catch (error) {
      if (
        error instanceof OutfitBotError ||
        error instanceof HouseholdError ||
        error instanceof HouseholdObservationError ||
        error instanceof ObservationPlanError ||
        error instanceof WeatherLogError
      ) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      res.status(503).json({ error: "Outfit conversation unavailable. Check the local archive." });
    }
  });
  app.post("/mcp", async (req: AgentRequest & LocalAdminRequest, res: McpResponse) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.origin !== undefined || !globalAgent(req)) {
      res.status(403).json({ error: "Use the trusted agent gateway." });
      return;
    }
    if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      res.status(415).json({ error: "Expected JSON." });
      return;
    }
    const db = localDatabase();
    if (!db) {
      res.status(503).json({ error: "Local archive is not enabled." });
      return;
    }
    let reply: Awaited<ReturnType<typeof handleMcpRequest>>;
    try {
      const boardId=req.headers["x-regardless-board-id"];
      if(isBrowserViewBoard(boardId)) {
        const key=agentToken(req);
        authorizeBrowserView(boardId,key);
        reply=await handleMcpRequest(db,req.body,req.headers["mcp-protocol-version"],{
          allowTool:()=>false,
          browserView:input=>publishBrowserView(boardId,key,input),
        });
      } else reply = await useBoardProfile(boardId, req, () => {
        const options = homeAgentOptions(req.headers["x-regardless-board-id"], req);
        return handleMcpRequest(db, req.body, req.headers["mcp-protocol-version"], {
          allowTool: (name) => canUseAgentTool(name, options.pairedHome === true, !!options.namedAgentId),
          ...(checkoutAvailable() && checkoutPeer(req) && options.pairedHome===true &&
            authenticateAgent(req.headers.authorization)?.codeEdit===true ? {checkout:async (raw:unknown)=>{
              const checkout=parseCheckoutRequest(raw);
              if(!checkout)return {status:"invalid-checkout-request"};
              return runHostCheckout(checkout.action,checkout.input);
            }} : {}),
          execute: (database, body) => observedAgentTool(database, body, req, req.headers["x-regardless-board-id"]),
        });
      });
    } catch (error) {
      if (error instanceof BoardError) {
        res.status(403).json({ error: "Invalid paired agent session." });
        return;
      }
      throw error;
    }
    if (reply.status === 202) {
      res.status(202).end();
      return;
    }
    res.status(reply.status).json(reply.body);
  });
  for (const method of ["get", "delete"] as const)
    app[method]("/mcp", (req: AgentRequest, res: McpResponse) => {
      if (!globalAgent(req) || req.headers.origin !== undefined) {
        res.status(403).end();
        return;
      }
      res.setHeader("Allow", "POST");
      res.status(405).end();
    });
}

