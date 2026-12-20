import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { agentIdentityConfigured, authenticateAgent } from "./agent-identity.js";

const claude = "example_claude_work_credentials_only_0";
const muse = "example_muse_work_credentials_only_01";
const legacy = "example_legacy_work_credentials_only_2";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const grant = (id: string, value = claude) => ({ id, sha256: hash(value) });
const registry = (...named: object[]) => JSON.stringify(named);
const creds = { REGARDLESS_AGENT_CREDENTIALS: registry(grant("claude"), grant("muse", muse)), REGARDLESS_AGENT_TOKEN: legacy };
const auth = (value: string, environment: NodeJS.ProcessEnv = creds) => authenticateAgent("Bearer " + value, environment);
it("assigns each distinct bearer its server-named identity and preserves the legacy migration path", () => {
  expect(agentIdentityConfigured(creds)).toBe(true);
  expect(auth(claude)).toEqual({ id: "claude", kind: "named" });
  expect(auth(muse)).toEqual({ id: "muse", kind: "named" });
  expect(auth(legacy)).toEqual({ id: "legacy", kind: "legacy" });
  expect(auth(hash(claude))).toBeUndefined();
  expect(auth(claude + "\n")).toBeUndefined();
  expect(auth(claude + "x")).toBeUndefined();
  expect(auth(claude, { REGARDLESS_AGENT_CREDENTIALS: registry(grant("claude")) })).toEqual({ id: "claude", kind: "named" });
  expect(auth(legacy, { REGARDLESS_AGENT_TOKEN: legacy })).toEqual({ id: "legacy", kind: "legacy" });
});
it("fails closed, even with legacy set, for malformed or ambiguous named configuration", () => {
  for (const setting of [
    "",
    "{}",
    "[",
    registry(grant("legacy")),
    registry(grant("Claude")),
    registry(grant("claude\n")),
    registry(grant("claude"), grant("claude", muse)),
    registry(grant("claude"), grant("muse")),
    registry({ ...grant("claude"), token: claude }),
    registry(grant("claude", legacy)),
    registry(...Array.from({ length: 65 }, (_, i) => grant("agent" + i, claude + i))),
    registry({ ...grant("claude"), sha256: hash(claude) + "\n" }),
    " ".repeat(8193) + "[]",
  ]) {
    const env = { ...creds, REGARDLESS_AGENT_CREDENTIALS: setting };
    expect(agentIdentityConfigured(env)).toBe(false);
    expect(auth(claude, env)).toBeUndefined();
    expect(auth(legacy, env)).toBeUndefined();
  }
});
it("never accepts admin, hashed admin-login or outfit bot credentials as agent bearers", () => {
  for (const [key, value] of [
    ["REGARDLESS_ADMIN_TOKEN", claude],
    ["REGARDLESS_OUTFIT_BOT_TOKEN", claude],
    ["REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256", hash(claude)],
  ]) {
    const env = { ...creds, [key!]: value };
    expect(agentIdentityConfigured(env)).toBe(false);
    expect(auth(claude, env)).toBeUndefined();
  }
  expect(auth(legacy, { REGARDLESS_AGENT_TOKEN: legacy, REGARDLESS_ADMIN_TOKEN: legacy })).toBeUndefined();
  expect(auth(legacy, { REGARDLESS_AGENT_TOKEN: legacy, REGARDLESS_OUTFIT_BOT_TOKEN: legacy })).toBeUndefined();
  expect(auth(legacy, { REGARDLESS_AGENT_TOKEN: legacy, REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256: hash(legacy) })).toBeUndefined();
});
