/** Installations are looked up, not invoked; invalid approvals and non-admin callers fail closed. */
import { mkdtemp, mkdir, writeFile, rm, chmod, symlink } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { discoverInstalledAi } from "./installed-ai.js";
import { parseInstalledAiDecision } from "./installed-ai-approvals.js";
import { hasInstalledAiAdmin, isLocalAiRequest } from "../server/installed-ai-routes.js";

it("takes the first matching executable in absolute PATH and does not run it", async () => {
  const root = await mkdtemp(join(tmpdir(), "regardless-ai-"));
  try {
    const first = join(root, "first"),
      second = join(root, "second");
    await Promise.all([mkdir(first), mkdir(second)]);
    const mark = join(root, "unexpected-invocation");
    const real = join(first, "tool");
    await writeFile(real, "#!/bin/sh\ntouch '" + mark + "'\n", { mode: 0o755 });
    await symlink(real, join(first, "codex"));
    await writeFile(join(second, "codex"), "", { mode: 0o755 });
    await mkdir(join(first, "gemini"));
    await writeFile(join(first, "claude"), "", { mode: 0o644 });
    const path = [".", first, second].join(delimiter);
    const [found] = await discoverInstalledAi(path);
    expect(found).toMatchObject({ id: "codex", label: "Codex" });
    expect(await discoverInstalledAi(path)).toHaveLength(1);
    expect(Object.keys(found ?? {}).sort()).toEqual(["fingerprint", "id", "label"]);
    const { access } = await import("node:fs/promises");
    await expect(access(mark)).rejects.toMatchObject({ code: "ENOENT" });
    await chmod(real, 0o644);
    expect((await discoverInstalledAi(path))[0]?.fingerprint).not.toBe(found?.fingerprint);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("requires an exact decision for an allowlisted executable identity", () => {
  const accepted = { id: "codex", fingerprint: "a".repeat(64), approved: true };
  expect(parseInstalledAiDecision(accepted)).toEqual(accepted);
  for (const invalid of [
    { ...accepted, command: "whoami" },
    { ...accepted, id: "sh" },
    { ...accepted, approved: 1 },
    { ...accepted, fingerprint: "latest" },
  ]) {
    expect(() => parseInstalledAiDecision(invalid)).toThrow("Choose a detected tool");
  }
});

it("requires a real loopback connection plus local Host and same origin", () => {
  const local = {
    headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
    socket: { remoteAddress: "::ffff:127.0.0.1" },
  };
  expect(isLocalAiRequest(local)).toBe(true);
  expect(isLocalAiRequest({ ...local, headers: { host: "[::1]:3000" }, socket: { remoteAddress: "::1" } })).toBe(true);
  expect(isLocalAiRequest({ ...local, socket: { remoteAddress: "192.0.2.1" } })).toBe(false);
  expect(isLocalAiRequest({ ...local, headers: { host: "elsewhere.test" } })).toBe(false);
  expect(isLocalAiRequest({ ...local, headers: { ...local.headers, origin: "http://localhost:9999" } })).toBe(false);
  expect(isLocalAiRequest({ ...local, headers: { ...local.headers, "sec-fetch-site": "cross-site" } })).toBe(false);
});

it("allows only a strong distinct admin credential", () => {
  const env = { REGARDLESS_ADMIN_TOKEN: "admin_" + "a".repeat(32), REGARDLESS_AGENT_TOKEN: "agent_" + "b".repeat(32) };
  expect(hasInstalledAiAdmin("Bearer " + env.REGARDLESS_ADMIN_TOKEN, env)).toBe(true);
  expect(hasInstalledAiAdmin("Bearer " + env.REGARDLESS_AGENT_TOKEN, env)).toBe(false);
  expect(hasInstalledAiAdmin(undefined, env)).toBe(false);
  expect(
    hasInstalledAiAdmin("Bearer " + env.REGARDLESS_ADMIN_TOKEN, { ...env, REGARDLESS_OUTFIT_BOT_TOKEN: env.REGARDLESS_ADMIN_TOKEN }),
  ).toBe(false);
  expect(hasInstalledAiAdmin("Bearer tiny", { REGARDLESS_ADMIN_TOKEN: "tiny" })).toBe(false);
});

it("cannot enroll or change state over forwarded or cross-origin browser requests", async () => {
  const { browserAdminMutation } = await import("../server/installed-ai-routes.js");
  const request = {
    headers: {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "x-regardless-local": "1",
      "content-type": "application/json",
    },
    socket: { remoteAddress: "127.0.0.1" },
  };
  expect(browserAdminMutation(request)).toBe(true);
  expect(browserAdminMutation({ ...request, headers: { ...request.headers, origin: "https://127.0.0.1:3000" } })).toBe(false);
  expect(browserAdminMutation({ ...request, headers: { ...request.headers, origin: "https://127.0.0.1:3000" } }, true)).toBe(true);
  expect(browserAdminMutation({ ...request, headers: { ...request.headers, forwarded: "for=192.0.2.1" } })).toBe(false);
  expect(browserAdminMutation({ ...request, headers: { ...request.headers, "x-forwarded-host": "localhost" } })).toBe(false);
  const { origin: _origin, ...withoutOrigin } = request.headers;
  expect(browserAdminMutation({ ...request, headers: withoutOrigin })).toBe(false);
});

it("issues a scoped session-only HTTP credential and rejects duplicate cookies", async () => {
  const { browserAdminCookie, browserAdminToken, parseBrowserAdminClaim } = await import("../storage/browser-admin.js");
  const token = "a".repeat(43);
  const plain = browserAdminCookie(token, false);
  expect(plain).toContain("HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=");
  expect(plain).not.toContain("Secure");
  expect(browserAdminCookie(token, true)).toMatch(/; Secure$/);
  const value = plain.split(";")[0];
  expect(browserAdminToken(value)).toBe(token);
  expect(browserAdminToken(value + "; " + value)).toBeUndefined();
  expect(browserAdminToken("regardless_browser_admin=invalid")).toBeUndefined();
  expect(parseBrowserAdminClaim({})).toEqual({ kind: "first" });
  expect(parseBrowserAdminClaim({ recover: true })).toEqual({ kind: "recover" });
  expect(parseBrowserAdminClaim({ login: true })).toBeUndefined();
  expect(parseBrowserAdminClaim({ password: "example" })).toEqual({ kind: "password", password: "example" });
  expect(parseBrowserAdminClaim({ password: "x".repeat(513) })).toBeUndefined();
  expect(parseBrowserAdminClaim({ recover: true, token })).toBeUndefined();
});
