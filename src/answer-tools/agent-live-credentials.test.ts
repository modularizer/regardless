import { createHash } from "node:crypto";
import { mkdtempSync, chmodSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { authenticateAgent } from "./agent-identity.js";
import { issueLiveAgentCredential, listLiveAgentCredentials, revokeLiveAgentCredential } from "./agent-live-credentials.js";

describe("live browser-issued agent credentials", () => {
  it("stores SHA-256 only, lists names only, and applies issue and revocation without a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-agent-"));
    try {
      const env = { REGARDLESS_AGENT_STATE_DIR: dir };
      const { id, token } = issueLiveAgentCredential("weather", env);
      const other = issueLiveAgentCredential("forecast", env);
      const path = join(dir, "credentials.json");
      const content = readFileSync(path, "utf8");
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(content).toContain(createHash("sha256").update(token).digest("hex"));
      expect(content).not.toContain(token);
      expect(listLiveAgentCredentials(env)).toEqual([{ id }, { id: other.id }]);
      expect(authenticateAgent("Bearer " + token, env)).toEqual({ id, kind: "named" });
      expect(revokeLiveAgentCredential(id, env)).toEqual({ id, revoked: true });
      expect(authenticateAgent("Bearer " + token, env)).toBeUndefined();
      expect(authenticateAgent("Bearer " + other.token, env)).toEqual({ id: other.id, kind: "named" });
    } finally { rmSync(dir, { force: true, recursive: true }); }
  });
  it("preserves CLI identities and fails closed on duplicate names or readable files", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-agent-"));
    try {
      const cli = "z".repeat(42);
      const env = {
        REGARDLESS_AGENT_STATE_DIR: dir,
        REGARDLESS_AGENT_CREDENTIALS: JSON.stringify([{ id: "cli", sha256: createHash("sha256").update(cli).digest("hex") }]),
      };
      expect(() => issueLiveAgentCredential("cli", env)).toThrow("already exists");
      expect(() => revokeLiveAgentCredential("cli", env)).toThrow("No browser-issued");
      expect(() => issueLiveAgentCredential("bad\n", env)).toThrow("lowercase");
      expect(authenticateAgent("Bearer " + cli, env)).toEqual({ id: "cli", kind: "named" });
      const path = join(dir, "credentials.json");
      writeFileSync(path, "[]", { mode: 0o600 });
      chmodSync(path, 0o644);
      expect(authenticateAgent("Bearer " + cli, env)).toBeUndefined();
    } finally { rmSync(dir, { force: true, recursive: true }); }
  });
});

it("grants checkout access only to the explicitly scoped key and revokes it immediately",()=>{
  const dir=mkdtempSync(join(tmpdir(),"live-agent-code-"));
  try {
    const env={REGARDLESS_AGENT_STATE_DIR:dir};
    const ordinary=issueLiveAgentCredential("ordinary",env);
    const developer=issueLiveAgentCredential("developer",env,true);
    expect(authenticateAgent("Bearer "+ordinary.token,env)).not.toHaveProperty("codeEdit");
    expect(authenticateAgent("Bearer "+developer.token,env)).toEqual({id:"developer",kind:"named",codeEdit:true});
    expect(listLiveAgentCredentials(env)).toEqual([{id:"ordinary"},{id:"developer",codeEdit:true}]);
    revokeLiveAgentCredential("developer",env);
    expect(authenticateAgent("Bearer "+developer.token,env)).toBeUndefined();
    expect(authenticateAgent("Bearer "+issueLiveAgentCredential("developer",env).token,env)).not.toHaveProperty("codeEdit");
  } finally { rmSync(dir,{force:true,recursive:true}); }
});
