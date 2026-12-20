import { describe, expect, it, vi } from "vitest";
import type { HttpApp } from "../http-types.js";
import { mountAdminRoutes } from "./admin.js";

const fixture = vi.hoisted(() => ({
  state: vi.fn(),
  mutation: vi.fn(),
  direct: vi.fn(),
  issue: vi.fn(),
  revoke: vi.fn(),
}));
vi.mock("../../answer-tools/agent-live-credentials.js", () => ({
  issueLiveAgentCredential: fixture.issue,
  revokeLiveAgentCredential: fixture.revoke,
  listLiveAgentCredentials: () => [{ id: "weather" }],
  AgentCredentialError: class extends Error {},
}));
vi.mock("../../storage/browser-admin.js", () => ({
  browserAdminToken: () => "cookie",
  localBrowserAdminState: fixture.state,
}));
vi.mock("../../webcams/archive.js", () => ({ localDatabase: () => ({}) }));
vi.mock("../installed-ai-routes.js", () => ({ browserAdminMutation: fixture.mutation, isLocalAiRequest: fixture.direct }));
vi.mock("../../answer-tools/agent-release-review.js", () => ({}));
vi.mock("../host-monitor.js", () => ({}));
vi.mock("../http-errors.js", () => ({}));

async function dispatch(method: "get" | "post", path: string, headers: Record<string, string> = {}, body?: unknown) {
  const stack = new Map<string, Parameters<HttpApp["post"]>[1]>();
  const mount = (verb: "GET" | "POST") => (route: string | RegExp, handler: Parameters<HttpApp["post"]>[1]) =>
    stack.set(verb + route.toString(), handler);
  const app: HttpApp = { get: mount("GET"), post: mount("POST"), disable: vi.fn(), use: vi.fn(), delete: vi.fn() };
  mountAdminRoutes(app);
  const invoke = stack.get(method.toUpperCase()+path) as ((req: object, res: object) => Promise<void>) | undefined;
  const json = vi.fn(), setHeader = vi.fn(), status = vi.fn().mockReturnValue({ json });
  await invoke?.({ headers, body, socket: {} }, { status, json, setHeader });
  return { status, json, setHeader };
}
describe("agent credential management routes", () => {
  it("keeps issuance behind an unlocked local cookie and same-origin mutation", async () => {
    const h = { "x-regardless-local":"1" };
    fixture.direct.mockReturnValue(true);
    fixture.mutation.mockReturnValue(true);
    fixture.state.mockReturnValue("locked");
    let r = await dispatch("post", "/api/admin/agentConnectIssue", h, { name:"weather" });
    expect(r.status).toHaveBeenCalledWith(401);
    fixture.state.mockReturnValue("admin");
    fixture.mutation.mockReturnValue(false);
    r = await dispatch("post", "/api/admin/agentConnectIssue", h, { name: "weather" });
    expect(r.status).toHaveBeenCalledWith(403);
    fixture.mutation.mockReturnValue(true);
    r = await dispatch("post", "/api/admin/agentConnectIssue", { ...h, "x-forwarded-for":"127.0.0.1" }, { name: "weather" });
    expect(r.status).toHaveBeenCalledWith(403);
    expect(fixture.issue).not.toHaveBeenCalled();
    fixture.issue.mockReturnValue({ id:"weather", token:"one-time-placeholder" });
    r = await dispatch("post", "/api/admin/agentConnectIssue", h, { name:"weather" });
    expect(fixture.issue).toHaveBeenCalledWith("weather");
    expect(r.setHeader).toHaveBeenCalledWith("Cache-Control","no-store");
    expect(r.status).toHaveBeenCalledWith(201);
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ id:"weather", token:"one-time-placeholder" }));
    const list = await dispatch("get", "/api/admin/agentConnectCredentials", h);
    expect(list.json).toHaveBeenCalledWith(expect.objectContaining({ agents:[{ id:"weather" }] }));
    expect(JSON.stringify(list.json.mock.calls)).not.toContain("one-time-placeholder");
  });
});
