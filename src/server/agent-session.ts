/** Who an agent request speaks for, and which tools that identity may use. */
import { createHash } from "node:crypto";
import { authorizeBoardAgent, boardPersonalOwner, publishBoardHomeRevision } from "../answer-tools/agent-board.js";
import { authenticateAgent } from "../answer-tools/agent-identity.js";
import { type AgentMvpOptions, agentCodeEnabled, isCodeTool, isHomeMutation, runAgentMvpTool } from "../answer-tools/agent-mvp.js";
import { agentReleaseEnabled } from "../answer-tools/agent-release-workflow.js";
import type { Database } from "../storage/database.js";
import { personalOwner, primaryProfileId, withPersonalOwner } from "../storage/personal-scope.js";
import { observeHostAction } from "./host-monitor.js";
import type { LocalWriteRequest, LogResponse } from "./http-types.js";

export type AgentRequest = LocalWriteRequest & {
  headers: LocalWriteRequest["headers"] & {
    authorization?: string;
    "x-regardless-board-key"?: string;
    "x-regardless-board-id"?: string;
    "mcp-protocol-version"?: string;
  };
  params: { id?: string };
};
export function themeInput(body: unknown) {
  return body !== null && typeof body === "object" && "theme" in body ? body.theme : undefined;
}
export function agentToken(req: AgentRequest) {
  return req.headers["x-regardless-board-key"];
}
export function globalAgent(req: AgentRequest) {
  return !!authenticateAgent(req.headers.authorization);
}
export function useBoardProfile<T>(id: unknown, req: AgentRequest, execute: () => T) {
  const profile = id === undefined ? primaryProfileId : boardPersonalOwner(id, agentToken(req));
  return withPersonalOwner(profile, execute);
}
export function agentAccess(req: AgentRequest, res: LogResponse, id: unknown) {
  if (globalAgent(req)) return true;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "")) {
    res.status(403).json({ error: "This agent connection needs the configured gateway token." });
    return false;
  }
  try {
    authorizeBoardAgent(id, agentToken(req));
    return true;
  } catch {
    res.status(403).json({ error: "Connect a local agent or use the configured gateway token." });
    return false;
  }
}
export function homeAgentOptions(boardId: unknown, req: AgentRequest): AgentMvpOptions {
  // Called only inside useBoardProfile after validating the live board's agent key.
  const identity = authenticateAgent(req.headers.authorization);
  return boardId === undefined
    ? {}
    : {
        pairedHome: true,
        onHomeChanged: (rev: number) => publishBoardHomeRevision(boardId, agentToken(req), rev),
        ...(identity?.kind === "named" ? { namedAgentId: identity.id } : {}),
      };
}
export function monitorAgent(req: AgentRequest, boardId: unknown) {
  return (
    authenticateAgent(req.headers.authorization)?.id ??
    (typeof boardId === "string" ? "paired-" + createHash("sha256").update(boardId).digest("hex").slice(0, 10) : undefined)
  );
}
export async function observedAgentTool(db: Database, request: unknown, req: AgentRequest, boardId: unknown) {
  const options = homeAgentOptions(boardId, req),
    id = monitorAgent(req, boardId);
  const name = request && typeof request === "object" && "tool" in request ? request.tool : undefined;
  const action =
    name === "draft_weather_record"
      ? "record"
      : name === "discover_public_weather"
        ? "review-weather"
        : typeof name === "string" && !isCodeTool(name) && !isHomeMutation(name)
          ? "search"
          : undefined;
  if (id && action) observeHostAction({ agentId: id, action, state: "started", profileId: personalOwner() });
  try {
    const result = await runAgentMvpTool(db, request, options);
    if (id && action) observeHostAction({ agentId: id, action, state: "succeeded", profileId: personalOwner() });
    return result;
  } catch (error) {
    if (id && action) observeHostAction({ agentId: id, action, state: "failed", profileId: personalOwner() });
    throw error;
  }
}
export function canUseAgentTool(name: unknown, paired: boolean, named: boolean) {
  if (isHomeMutation(name)) return paired;
  if (!isCodeTool(name)) return true;
  return (
    paired &&
    named &&
    agentCodeEnabled() &&
    ((name !== "request_code_release" && name !== "execute_approved_release") || agentReleaseEnabled())
  );
}
export function hasPairedHome(req: AgentRequest) {
  const id = req.headers["x-regardless-board-id"];
  if (!id) return false;
  try {
    authorizeBoardAgent(id, agentToken(req));
    return true;
  } catch {
    return false;
  }
}
