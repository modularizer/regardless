/** Browser-issued named credentials shared by app and read-only loopback gateway. Only hashes persist. */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export type NamedAgentHash = Readonly<{ id: string; sha256: string; codeEdit?: true }>;
const filename = "credentials.json";
const name = /^[a-z][a-z0-9_-]{0,47}(?![\s\S])/;
const hash = /^[a-f0-9]{64}(?![\s\S])/;

export class AgentCredentialError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 503, message: string) { super(message); }
}

export function agentCredentialDirectory(env: NodeJS.ProcessEnv = process.env) {
  const dir = env.REGARDLESS_AGENT_STATE_DIR;
  return dir && dir.length <= 4096 && isAbsolute(dir) ? dir : undefined;
}

export function parseNamedAgentHashes(value: string): NamedAgentHash[] | null {
  if (Buffer.byteLength(value) > 8192) return null;
  const ids = new Set(["legacy"]), hashes = new Set<string>();
  try {
    const rows: unknown = JSON.parse(value);
    if (!Array.isArray(rows) || rows.length > 64) return null;
    const entries: NamedAgentHash[] = [];
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).some(field=>!["id","sha256","codeEdit"].includes(field)) ||
          ("codeEdit" in row && row.codeEdit!==true) ||
          !("id" in row) || !("sha256" in row) || typeof row.id !== "string" ||
          typeof row.sha256 !== "string" || !name.test(row.id) || !hash.test(row.sha256) ||
          ids.has(row.id) || hashes.has(row.sha256)) return null;
      ids.add(row.id);
      hashes.add(row.sha256);
      entries.push({ id: row.id, sha256: row.sha256, ...("codeEdit" in row && row.codeEdit===true ? {codeEdit:true} : {}) });
    }
    return entries;
  } catch { return null; }
}

export function readLiveAgentHashes(env: NodeJS.ProcessEnv = process.env): NamedAgentHash[] | null {
  const path = agentCredentialDirectory(env);
  if (!path) return env.REGARDLESS_AGENT_STATE_DIR ? null : [];
  let fd: number | undefined;
  try {
    fd = openSync(join(path, filename), constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 8192 || (stat.mode & 0o077) !== 0) return null;
    return parseNamedAgentHashes(readFileSync(fd, "utf8"));
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT" ? [] : null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function writeLiveAgentHashes(dir: string, rows: NamedAgentHash[]) {
  const file = join(dir, filename);
  const temp = join(dir, "." + filename + "." + randomBytes(12).toString("hex"));
  try {
    mkdirSync(dir, { mode: 0o700, recursive: true });
    writeFileSync(temp, JSON.stringify(rows) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function registry(env: NodeJS.ProcessEnv) {
  const dir = agentCredentialDirectory(env);
  if (!dir) throw new AgentCredentialError(503, "Enable the agent credential volume before managing connections.");
  const live = readLiveAgentHashes(env);
  const configured = parseNamedAgentHashes(env.REGARDLESS_AGENT_CREDENTIALS ?? "[]");
  if (!live || !configured) throw new AgentCredentialError(503, "The agent credential registry is unavailable.");
  return { dir, live, configured };
}

export function listLiveAgentCredentials(env: NodeJS.ProcessEnv = process.env) {
  return registry(env).live.map(({ id, codeEdit }) => ({ id, ...(codeEdit ? {codeEdit:true} : {}) }));
}

export function issueLiveAgentCredential(id: unknown, env: NodeJS.ProcessEnv = process.env, codeEdit=false) {
  if (typeof id !== "string" || !name.test(id) || id === "legacy")
    throw new AgentCredentialError(400, "Choose a lowercase name like weather-assistant.");
  const { dir, live, configured } = registry(env);
  if ([...live, ...configured].some((entry) => entry.id === id)) throw new AgentCredentialError(409, "That agent name already exists.");
  if (live.length + configured.length >= 64) throw new AgentCredentialError(409, "The named agent registry is full.");
  const token = randomBytes(32).toString("base64url");
  const sha256 = createHash("sha256").update(token).digest("hex");
  // App is the sole writer; the entire read/update/rename is synchronous to serialize its concurrent requests.
  writeLiveAgentHashes(dir, [...live, { id, sha256, ...(codeEdit===true ? {codeEdit:true} : {}) }]);
  return { id, token, ...(codeEdit===true ? {codeEdit:true} : {}) };
}

export function revokeLiveAgentCredential(id: unknown, env: NodeJS.ProcessEnv = process.env) {
  if (typeof id !== "string" || !name.test(id)) throw new AgentCredentialError(400, "Choose a valid agent name.");
  const { dir, live } = registry(env);
  const next = live.filter((row) => row.id !== id);
  if (next.length === live.length) throw new AgentCredentialError(404, "No browser-issued credential with that name.");
  writeLiveAgentHashes(dir, next);
  return { id, revoked: true };
}
