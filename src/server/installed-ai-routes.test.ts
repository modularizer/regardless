import { beforeEach, expect, it, vi } from "vitest";
import type { IncomingMessage } from "node:http";
import type { HttpApp } from "./http-types.js";
import { installedAskAccess, mountInstalledAiRoutes } from "./installed-ai-routes.js";
import { installedAskRunnerChoices } from "../answer-tools/installed-ask-runners.js";

const { database, list, decide } = vi.hoisted(() => ({
  database: vi.fn(),
  list: vi.fn(),
  decide: vi.fn(),
}));
vi.mock("../webcams/archive.js", () => ({ localDatabase: database }));
vi.mock("../answer-tools/installed-ai.js", () => ({ discoverInstalledAi: vi.fn() }));
vi.mock("../answer-tools/installed-ai-approvals.js", () => ({
  listInstalledAi: list,
  decideInstalledAi: decide,
  InstalledAiError: Error,
}));
vi.mock("../storage/browser-admin.js", () => ({}));
vi.mock("./admin-password.js", () => ({}));

const local = (host = "localhost:3000", remoteAddress = "::1", headers: IncomingMessage["headers"] = {}) =>
  ({ headers: { host, ...headers }, socket: { remoteAddress } }) as IncomingMessage;

beforeEach(() => {
  vi.resetAllMocks();
  database.mockReturnValue({});
  list.mockResolvedValue([]);
});

it.each([
  ["localhost:3000", "::1"],
  ["127.0.0.1:3000", "127.0.0.1"],
  ["127.0.0.1:3000", "::ffff:127.0.0.1"],
  ["[::1]:3000", "::1"],
])("treats direct %s as owner without cookies or a database", async (host, ip) => {
  database.mockReturnValue(undefined);
  const owner = await installedAskAccess(local(host, ip));
  expect(owner).toEqual({ owner: true });
  const runners = await installedAskRunnerChoices(owner, {
    find: async () => null,
    hostTools: async () => new Set(["host-claude-code", "host-codex-cli", "host-freebuff"]),
  });
  expect(runners.map(({ label, hostDetected, available }) => [label, hostDetected, available])).toEqual([
    ["Claude Code", true, false],
    ["Codex CLI", true, false],
    ["Freebuff", true, false],
  ]);
});

it("only restores an approved Claude fingerprint and keeps same-origin protection for writes", async () => {
  const headers = { origin: "http://localhost:3000", "content-type": "application/json", "x-regardless-local": "1" };
  const direct = local(undefined, undefined, headers);
  expect(await installedAskAccess(direct, true)).toEqual({ owner: true });
  list.mockResolvedValue([{ id: "claude", approved: true, fingerprint: "fixture" }]);
  expect(await installedAskAccess(direct, true)).toEqual({ owner: true, approvedClaudeFingerprint: "fixture" });
  expect(await installedAskAccess(local(), true)).toEqual({ owner: false });
  expect(await installedAskAccess(local(undefined, undefined, { ...headers, origin: "http://localhost:3001" }), true)).toEqual({ owner: false });
});

it("denies remote peers, nonlocal hosts, forwarded requests, and cross-origin browser requests", async () => {
  for (const req of [
    local("localhost:3000", "192.168.1.2"),
    local("regardless.example"),
    local(undefined, undefined, { forwarded: "for=192.168.1.2" }),
    local(undefined, undefined, { "x-forwarded-for": "192.168.1.2" }),
    local(undefined, undefined, { "cf-connecting-ip": "192.168.1.2" }),
    local(undefined, undefined, { via: "proxy" }),
    local(undefined, undefined, { "sec-fetch-site": "same-site" }),
    local(undefined, undefined, { "sec-fetch-site": "cross-site" }),
  ]) expect(await installedAskAccess(req)).toEqual({ owner: false });
  expect(list).not.toHaveBeenCalled();
});

it("lists and saves tool review on direct localhost without enrollment, not through a proxy", async () => {
  const handlers = new Map<string, (req: IncomingMessage, res: unknown) => Promise<void>>();
  const collect = (method: string) => (url: string, handler: (req: IncomingMessage, res: unknown) => Promise<void>) =>
    handlers.set(method + url, handler);
  mountInstalledAiRoutes({ get: collect("GET"), post: collect("POST") } as unknown as HttpApp);
  const res = { json: vi.fn(), setHeader: vi.fn(), status: vi.fn() };
  res.status.mockReturnValue(res);
  const path = "/api/admin/installed-ai";
  await handlers.get("GET" + path)!(local(), res);
  expect(res.json).toHaveBeenLastCalledWith({ tools: [] });
  await handlers.get("POST" + path)!(local(undefined, undefined, {
    origin: "http://localhost:3000", "content-type": "application/json", "x-regardless-local": "1",
  }), res);
  expect(decide).toHaveBeenCalledOnce();
  await handlers.get("GET" + path)!(local(undefined, undefined, { "x-forwarded-host": "weather.example" }), res);
  expect(res.status).toHaveBeenLastCalledWith(403);
});
