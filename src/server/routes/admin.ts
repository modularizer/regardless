/** Host activity and release review for the unlocked local admin browser. */
import {
  AgentCredentialError, issueLiveAgentCredential, listLiveAgentCredentials, revokeLiveAgentCredential,
} from "../../answer-tools/agent-live-credentials.js";
import { decideReleaseReview, listReleaseReviews } from "../../answer-tools/agent-release-review.js";
import { browserAdminToken, localBrowserAdminState } from "../../storage/browser-admin.js";
import { localDatabase } from "../../webcams/archive.js";
import { hostMonitorSnapshot, observeHostAction } from "../host-monitor.js";
import { sensorError } from "../http-errors.js";
import type { LocalAdminRequest, LocalAdminResponse, HttpApp } from "../http-types.js";
import { issueRemoteAccessGrant,listRemoteAccessGrants,remoteAccessConfigured,RemoteAccessGrantError,revokeRemoteAccessGrant } from "../remote-access-grants.js";
import { browserAdminMutation, isLocalAiRequest } from "../installed-ai-routes.js";

async function adminMonitor(req: LocalAdminRequest, res: LocalAdminResponse, write = false, unlockMessage = "Unlock the local admin browser before reviewing host activity.") {
  res.setHeader("Cache-Control", "no-store");
  const direct =
    isLocalAiRequest(req) && !Object.keys(req.headers).some((k) => k === "forwarded" || k === "x-real-ip" || k.startsWith("x-forwarded-"));
  if (!direct || (write && !browserAdminMutation(req, "encrypted" in req.socket && req.socket.encrypted === true))) {
    res.status(403).json({ error: "Open the local admin page directly on loopback." });
    return false;
  }
  const db = localDatabase();
  if (!db || (await localBrowserAdminState(db, browserAdminToken(req.headers.cookie))) !== "admin") {
    res.status(401).json({ error: unlockMessage });
    return false;
  }
  return true;
}

const browserGatewayPort = () => {
  const value = Number(process.env.REGARDLESS_AGENT_PORT ?? 3001);
  return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : 3001;
};

async function connectionAdmin(req: LocalAdminRequest, res: LocalAdminResponse, write: boolean, action: () => void) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.headers["x-regardless-local"] !== "1") {
    res.status(403).json({ error: "Manage agent connections from the local admin browser." });
    return;
  }
  try {
    if (await adminMonitor(req, res, write, "Unlock the local admin browser before managing agent connections.")) action();
  } catch (error) {
    if (error instanceof AgentCredentialError || error instanceof RemoteAccessGrantError) res.status(error.status).json({ error: error.message });
    else res.status(503).json({ error: "Agent connection setup is unavailable." });
  }
}

function field(body: unknown, prop: "id" | "name" | "codeEdit" | "kind") {
  return body && typeof body === "object" && Object.hasOwn(body, prop) ? (body as Record<string, unknown>)[prop] : undefined;
}

export function mountAdminRoutes(app: HttpApp): void {
  app.get("/api/admin/agentConnectCredentials", (req: LocalAdminRequest, res: LocalAdminResponse) =>
    connectionAdmin(req, res, false, () => res.json({ agents: listLiveAgentCredentials(), gatewayPort: browserGatewayPort(), codeEditAvailable:process.env.NODE_ENV==="development" })),
  );
  app.post("/api/admin/agentConnectIssue", (req: LocalAdminRequest, res: LocalAdminResponse) =>
    connectionAdmin(req, res, true, () => res.status(201).json({
      ...issueLiveAgentCredential(field(req.body, "name"),process.env,process.env.NODE_ENV==="development" && field(req.body,"codeEdit")===true), gatewayPort: browserGatewayPort(),
    })),
  );
  app.post("/api/admin/agentConnectRevoke", (req: LocalAdminRequest, res: LocalAdminResponse) =>
    connectionAdmin(req, res, true, () => res.json(revokeLiveAgentCredential(field(req.body, "id")))),
  );
  app.get("/api/admin/remoteAccessGrants", (req:LocalAdminRequest,res:LocalAdminResponse)=>
    connectionAdmin(req,res,false,()=>res.json({grants:listRemoteAccessGrants(),configured:remoteAccessConfigured()})));
  app.post("/api/admin/remoteAccessIssue", (req:LocalAdminRequest,res:LocalAdminResponse)=>
    connectionAdmin(req,res,true,()=>res.status(201).json(issueRemoteAccessGrant(field(req.body,"name"),field(req.body,"kind")))));
  app.post("/api/admin/remoteAccessRevoke", (req:LocalAdminRequest,res:LocalAdminResponse)=>
    connectionAdmin(req,res,true,()=>res.json(revokeRemoteAccessGrant(field(req.body,"id")))));
  app.get("/api/admin/host-monitor", async (req: LocalAdminRequest, res: LocalAdminResponse) => {
    try {
      if (await adminMonitor(req, res)) res.json(hostMonitorSnapshot());
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/api/admin/release-review", async (req: LocalAdminRequest, res: LocalAdminResponse) => {
    try {
      if (await adminMonitor(req, res)) res.json(listReleaseReviews());
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/api/admin/release-review", async (req: LocalAdminRequest, res: LocalAdminResponse) => {
    try {
      if (!(await adminMonitor(req, res, true))) return;
      const decision = decideReleaseReview(req.body);
      observeHostAction({
        agentId: decision.agentId,
        profileId: decision.profileId,
        action: decision.phase === "approved" ? "approve-release" : "reject-release",
        state: decision.phase === "approved" ? "approved" : "rejected",
      });
      res.json(listReleaseReviews());
    } catch (error) {
      sensorError(res, error);
    }
  });
}
