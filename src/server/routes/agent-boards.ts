/** Expiring live boards and server-rendered visuals. */
import {
  BoardError,
  boardDisplayForRender,
  boardPersonalOwner,
  closeBoard,
  createBoard,
  getBoardTheme,
  publishBoard,
  publishBrowserView,
  readBoard,
  subscribeBoard,
  updateBoardTheme,
} from "../../answer-tools/agent-board.js";
import { authenticateAgent } from "../../answer-tools/agent-identity.js";
import { renderVisualSelection } from "../../answer-tools/server-components.js";
import { parseVisualGet } from "../../answer-tools/visual-get.js";
import { type AgentRequest, agentAccess, agentToken, monitorAgent, themeInput } from "../agent-session.js";
import { observeHostAction, observeHostRequest } from "../host-monitor.js";
import { sensorError } from "../http-errors.js";
import type { LogResponse, VisualResponse, HttpApp } from "../http-types.js";
import { localWrite, sensorId } from "../http.js";

function visualHeaders(res: VisualResponse) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
}

async function sendAgentVisual(req: AgentRequest, res: VisualResponse, boardId: unknown, visual: unknown) {
  if (!agentAccess(req, res, boardId)) return;
  const result = await renderVisualSelection(visual, getBoardTheme(boardId, agentToken(req)), () =>
    boardDisplayForRender(boardId, agentToken(req)),
  );
  res.setHeader("Content-Type", result.mime);
  res.end(result.bytes);
}

type SseResponse = LogResponse & {
  setHeader(name: string, value: string): void;
  write(data: string): boolean;
  end(): void;
  on(event: "close", fn: () => void): void;
};

export function mountAgentBoardRoutes(app: HttpApp): void {
  app.post("/agentBoardStart", (req: AgentRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      const viewOnly=req.body && typeof req.body==="object" && "purpose" in req.body && req.body.purpose==="weather-view";
      res.status(201).json(createBoard(themeInput(req.body),viewOnly ? "weather-view" : "profile"));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/agentBoardTheme", (req: AgentRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      updateBoardTheme(sensorId(req.body), agentToken(req), themeInput(req.body));
      res.json({ ok: true });
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/agentBoardEnd", (req: AgentRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      closeBoard(sensorId(req.body), agentToken(req));
      res.json({ closed: true });
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/agentBoardPublish", (req: AgentRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const body: Record<string, unknown> = req.body && typeof req.body === "object" ? Object.fromEntries(Object.entries(req.body)) : {};
    if(Object.hasOwn(body,"view")) {
      if(!authenticateAgent(req.headers.authorization)) { res.status(403).json({error:"Use your authenticated agent gateway."}); return; }
      try { res.json(publishBrowserView(body.id,agentToken(req),body.view)); }
      catch(error) { sensorError(res,error); }
      return;
    }
    if (!agentAccess(req, res, body.id)) return;
    try {
      const published = publishBoard(body.id, agentToken(req), body.display);
      const id = monitorAgent(req, body.id);
      if (id) {
        if (!authenticateAgent(req.headers.authorization))
          observeHostRequest({ method: "POST", pathname: "/agentBoardPublish", status: 200, durationMs: 0, agentId: id });
        observeHostAction({
          agentId: id,
          action: "publish-board",
          state: "succeeded",
          profileId: boardPersonalOwner(body.id, agentToken(req)),
        });
      }
      res.json(published);
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/agentVisual", async (req: AgentRequest, res: VisualResponse) => {
    visualHeaders(res);
    if (!localWrite(req, res)) return;
    const body: Record<string, unknown> = req.body && typeof req.body === "object" ? Object.fromEntries(Object.entries(req.body)) : {};
    try {
      await sendAgentVisual(req, res, body.boardId, body.visual);
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/agentVisual", async (req: AgentRequest & { originalUrl: string }, res: VisualResponse) => {
    visualHeaders(res);
    if (
      req.headers.origin !== undefined &&
      req.headers.origin !== `http://${req.headers.host}` &&
      req.headers.origin !== `https://${req.headers.host}`
    ) {
      res.status(403).json({ error: "Use a trusted agent connection." });
      return;
    }
    try {
      const { boardId, visual } = parseVisualGet(req.originalUrl);
      await sendAgentVisual(req, res, boardId, visual);
    } catch (error) {
      sensorError(res, error);
    }
  });
  /** Private visual companion for new live components. Only existing board data can be rendered here. */
  app.get(
    "/agentBoardComponent/:id",
    async (req: AgentRequest & { query: { index?: unknown; version?: unknown } }, res: VisualResponse) => {
      visualHeaders(res);
      try {
        const index = req.query.index,
          version = req.query.version;
        if (typeof index !== "string" || !/^[0-5]$/.test(index) || typeof version !== "string" || !/^\d{1,9}$/.test(version))
          throw new BoardError("Choose a valid live component.");
        const snapshot = readBoard(req.params.id, agentToken(req)),
          block = snapshot.display?.blocks[Number(index)];
        if (snapshot.version !== Number(version) || !block) throw new BoardError("That live component is no longer available.", 404);
        if (block.type !== "forecast-comparison" && block.type !== "condition-timeline")
          throw new BoardError("This card uses its browser renderer.");
        const result = await renderVisualSelection({ format: "svg", width: 560, component: block });
        res.setHeader("Content-Type", result.mime);
        res.end(result.bytes);
      } catch (error) {
        sensorError(res, error);
      }
    },
  );
  app.get("/agentBoardStream/:id", (req: AgentRequest, res: SseResponse) => {
    try {
      readBoard(req.params.id, agentToken(req));
    } catch (error) {
      sensorError(res, error);
      return;
    }
    let stop = () => {},
      streamStarted = false;
    try {
      stop = subscribeBoard(
        req.params.id,
        agentToken(req),
        (snapshot) => {
          if (!streamStarted) {
            res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
            res.setHeader("Cache-Control", "no-store, no-transform");
            res.setHeader("X-Accel-Buffering", "no");
            streamStarted = true;
          }
          if (!res.write("data: " + JSON.stringify(snapshot) + "\n\n")) res.end();
        },
        () => res.end(),
      );
      res.on("close", () => stop());
    } catch (error) {
      stop();
      sensorError(res, error);
    }
  });
}

