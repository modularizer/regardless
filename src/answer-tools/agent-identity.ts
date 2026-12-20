/** Named agents have independent server-only bearer hashes. The shared legacy grant is only a migration path. */
import { createHash, timingSafeEqual } from "node:crypto";
import { parseNamedAgentHashes, readLiveAgentHashes } from "./agent-live-credentials.js";

export type AgentIdentity = Readonly<{ id: string; kind: "named" | "legacy"; codeEdit?: true }>;
type Credential = { identity: AgentIdentity; digest: Buffer };
const bearerPattern = /^Bearer ([A-Za-z0-9_-]{32,128})(?![\s\S])/;
const tokenPattern = /^[A-Za-z0-9_-]{32,128}(?![\s\S])/;
const hashPattern = /^[a-f0-9]{64}(?![\s\S])/;
const digest = (token: string) => createHash("sha256").update(token).digest();
const configKeys = [
  "REGARDLESS_AGENT_CREDENTIALS",
  "REGARDLESS_AGENT_TOKEN",
  "REGARDLESS_OUTFIT_BOT_TOKEN",
  "REGARDLESS_ADMIN_TOKEN",
  "REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256",
] as const;

function registry(env: NodeJS.ProcessEnv): readonly Credential[] {
  const named = env.REGARDLESS_AGENT_CREDENTIALS;
  const legacy = env.REGARDLESS_AGENT_TOKEN ?? "";
  const occupied = new Set<string>();
  for (const token of [env.REGARDLESS_ADMIN_TOKEN, env.REGARDLESS_OUTFIT_BOT_TOKEN]) {
    if (token) occupied.add(digest(token).toString("hex"));
  }
  const adminLogin = env.REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256;
  if (adminLogin && hashPattern.test(adminLogin)) occupied.add(adminLogin);
  const entries: Credential[] = [];
  if (tokenPattern.test(legacy)) {
    const hash = digest(legacy),
      key = hash.toString("hex");
    if (!occupied.has(key)) entries.push({ identity: { id: "legacy", kind: "legacy" }, digest: hash });
    occupied.add(key);
  }
  const configured = parseNamedAgentHashes(named ?? "[]");
  const live = readLiveAgentHashes(env);
  // An invalid or conflicting registry fails closed; revoked live grants are read fresh on each request.
  if (!configured || !live || configured.length + live.length > 64) return [];
  const ids = new Set(["legacy"]);
  for (const row of [...configured, ...live]) {
    if (ids.has(row.id) || occupied.has(row.sha256)) return [];
    ids.add(row.id);
    occupied.add(row.sha256);
    entries.push({ identity: { id: row.id, kind: "named", ...(row.codeEdit===true ? {codeEdit:true} : {}) }, digest: Buffer.from(row.sha256, "hex") });
  }
  return entries;
}
let cached: readonly Credential[] = [];
let previous: (string | undefined)[] = [];
function trustedCredentials(env: NodeJS.ProcessEnv): readonly Credential[] {
  if (env !== process.env || env.REGARDLESS_AGENT_STATE_DIR) return registry(env);
  const values = configKeys.map((key) => env[key]);
  if (!values.every((value, i) => value === previous[i])) {
    cached = registry(env);
    previous = values;
  }
  return cached;
}

/** Invalid explicitly configured JSON closes both named and legacy agent access. */
export function agentIdentityConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return trustedCredentials(env).length > 0;
}

export function authenticateAgent(authorization: unknown, env: NodeJS.ProcessEnv = process.env): AgentIdentity | undefined {
  if (typeof authorization !== "string" || authorization.length > 135) return;
  const token = bearerPattern.exec(authorization)?.[1];
  if (!token) return;
  const offered = digest(token);
  let identity: AgentIdentity | undefined;
  for (const entry of trustedCredentials(env)) {
    // Always inspect every configured digest; don't reveal a match's position by short-circuiting.
    if (timingSafeEqual(offered, entry.digest)) identity = entry.identity;
  }
  return identity ? { ...identity } : undefined;
}
