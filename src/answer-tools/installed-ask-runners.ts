/** Host-only, explicitly selected, tool-free question interpretation. No action or execution provider. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { claudeWeatherPrompt, decodeClaudeWeatherResult } from "../../scripts/claude-weather-result.mjs";
import { detectedHostTools } from "./host-tool-inventory.js";
import type { ParserRequest } from "./history-plan-platform.js";

const known = [
  { id: "host-claude-code", label: "Claude Code", executables: ["claude"] },
  { id: "host-codex-cli", label: "Codex CLI", executables: ["codex"] },
  { id: "host-freebuff", label: "Freebuff", executables: ["freebuff"] },
  { id: "host-kilo", label: "Kilo Code", executables: ["kilo", "kilocode"] },
  { id: "host-freepi", label: "Freepi", executables: ["freepi", "free-pi-cli"] },
] as const;
export type AskRunnerId = (typeof known)[number]["id"];
export type AskRunnerAccess = { owner: boolean; approvedClaudeFingerprint?: string };
type Executable = { path: string; fingerprint: string };
type Result = { stdout: string };
type ProcessRead = (executable: string, args: string[], input: string, credential?: string) => Promise<Result>;
type Find = (names: readonly string[], path?: string) => Promise<Executable | null>;
type Options = {
  env?: NodeJS.ProcessEnv;
  find?: Find;
  invoke?: ProcessRead;
  unmanaged?: () => Promise<boolean>;
  hostTools?: () => Promise<ReadonlySet<string>>;
};
const claudeId = "host-claude-code";
const cliFeatures = [
  "--bare",
  "--tools",
  "--disallowedTools",
  "--strict-mcp-config",
  "--mcp-config",
  "--effort",
  "--max-turns",
  "--max-budget-usd",
  "--no-session-persistence",
  "--setting-sources",
];
const maxBytes = 32_768;
const timeMs = 20_000;

const code = (error: unknown) => (error && typeof error === "object" && "code" in error ? error.code : undefined);
async function findKnown(names: readonly string[], path = process.env.PATH ?? ""): Promise<Executable | null> {
  const dirs = [...new Set(path.split(delimiter).filter(isAbsolute))].slice(0, 128);
  for (const directory of dirs) {
    for (const name of names) {
      try {
        const resolved = await realpath(join(directory, name));
        const entry = await stat(resolved, { bigint: true });
        if (!entry.isFile()) continue;
        await access(resolved, constants.X_OK);
        const fingerprint = createHash("sha256")
          .update([resolved, entry.dev, entry.ino, entry.mode, entry.size, entry.mtimeNs, entry.ctimeNs].join("\0"))
          .digest("hex");
        return { path: resolved, fingerprint };
      } catch (error) {
        if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].includes(String(code(error)))) throw error;
      }
    }
  }
  return null;
}

async function unmanagedMachine() {
  // Managed policy can load machine-wide extensions independently of settings flags. Never run there.
  const managed =
    process.platform === "linux"
      ? ["/etc/claude-code"]
      : process.platform === "darwin"
        ? ["/Library/Application Support/ClaudeCode", "/etc/claude-code"]
        : null;
  if (!managed) return false;
  for (const path of managed) {
    try {
      await lstat(path);
      return false;
    } catch (error) {
      if (code(error) !== "ENOENT") return false;
    }
  }
  return true;
}
async function run(executable: string, args: string[], input: string, credential?: string): Promise<Result> {
  if (!isAbsolute(executable)) throw new Error("Invalid model runner.");
  const cleanHome = await mkdtemp(join(tmpdir(), "regardless-question-"));
  try {
    return await new Promise<Result>((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd: cleanHome,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: true,
        env: {
          PATH: [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
          HOME: cleanHome,
          XDG_CONFIG_HOME: cleanHome,
          XDG_CACHE_HOME: cleanHome,
          XDG_DATA_HOME: cleanHome,
          TMPDIR: cleanHome,
          LANG: "C.UTF-8",
          TERM: "dumb",
          DISABLE_AUTOUPDATER: "1",
          DISABLE_TELEMETRY: "1",
          DISABLE_ERROR_REPORTING: "1",
          CLAUDE_CODE_SKIP_PROMPT_HISTORY: "1",
          ...(credential ? { ANTHROPIC_API_KEY: credential } : {}),
        },
      });
      const out: Buffer[] = [];
      let bytes = 0,
        failed = false;
      const stop = () => {
        failed = true;
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* Already exited. */
          }
        }
        child.kill("SIGKILL");
      };
      const timer = setTimeout(stop, timeMs);
      const collect = (buffer: Buffer, stdout: boolean) => {
        bytes += buffer.length;
        if (bytes > maxBytes) stop();
        else if (stdout) out.push(buffer);
      };
      child.stdout.on("data", (chunk: Buffer) => collect(chunk, true));
      child.stderr.on("data", (chunk: Buffer) => collect(chunk, false));
      child.stdin.on("error", stop);
      child.on("error", () => {
        failed = true;
      });
      child.on("close", (status) => {
        clearTimeout(timer);
        if (child.pid) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* Group exited. */
          }
        }
        if (failed || status !== 0) reject(new Error("The installed interpreter did not complete."));
        else resolve({ stdout: Buffer.concat(out).toString("utf8") });
      });
      child.stdin.end(input);
    });
  } finally {
    await rm(cleanHome, { recursive: true, force: true });
  }
}

const supported = new Map<string, { at: number; check: Promise<boolean> }>();
async function verify(binary: Executable, invoke: ProcessRead) {
  const prior = supported.get(binary.fingerprint);
  if (prior && Date.now() - prior.at < 60_000) return prior.check;
  const check = (async () => {
    try {
      const version = await invoke(binary.path, ["--version"], "");
      const m = /(?:^|\s)2\.1\.(\d+)(?:\s|$)/.exec(version.stdout);
      if (!m || Number(m[1]) < 269) return false;
      const { stdout } = await invoke(binary.path, ["--help"], "");
      return cliFeatures.every((flag) => stdout.includes(flag));
    } catch {
      return false;
    }
  })();
  supported.clear();
  supported.set(binary.fingerprint, { at: Date.now(), check });
  return check;
}

const validCredential = (value: string | undefined): value is string =>
  typeof value === "string" && /^[!-~]{20,512}$/.test(value);
async function approvalReason(binary: Executable, context: AskRunnerAccess, options: Options) {
  const env = options.env ?? process.env;
  if (env.REGARDLESS_ASK_CLAUDE_ENABLED !== "1" || !validCredential(env.REGARDLESS_ASK_CLAUDE_API_KEY))
    return "Set up the dedicated Claude Code API key on the app host.";
  if (context.approvedClaudeFingerprint !== binary.fingerprint) return "Approve this Claude Code installation in local AI tools.";
  if (!(await (options.unmanaged ?? unmanagedMachine)())) return "A clean, unmanaged Linux or macOS runner is required.";
  if (!(await verify(binary, options.invoke ?? run))) return "Unsupported Claude Code version or safe headless flags.";
  return null;
}

/** Expose only owner-visible, detected choices. A detected executable does not imply a configured credential. */
export async function installedAskRunnerChoices(context: AskRunnerAccess, options: Options = {}) {
  if (!context.owner) return [];
  const find = options.find ?? findKnown,
    path = (options.env ?? process.env).PATH;
  const hostTools = await (options.hostTools ?? detectedHostTools)();
  const list = await Promise.all(
    known.map(async (item) => {
      const binary = await find(item.executables, path);
      const hostDetected = hostTools.has(item.id);
      if (!binary)
        return hostDetected
          ? {
              id: item.id,
              label: item.label,
              available: false,
              hostDetected: true,
              reason: "Found on the Docker host, but not runnable inside Regardless.",
            }
          : null;
      const reason =
        item.id === claudeId
          ? await approvalReason(binary, context, options)
          : "No verified tool-free question mode is integrated.";
      return {
        id: item.id,
        label: item.label,
        available: !reason,
        ...(hostDetected ? { hostDetected: true } : {}),
        ...(reason ? { reason } : { cloud: true }),
      };
    }),
  );
  return list.filter((item) => item !== null);
}

export function claudeQuestionArgs(config: ParserRequest) {
  return [
    "--print",
    "--bare",
    "--tools",
    "",
    "--disallowedTools",
    "*",
    "--strict-mcp-config",
    "--mcp-config",
    '{"mcpServers":{}}',
    "--setting-sources",
    "",
    "--no-session-persistence",
    "--max-turns",
    "1",
    "--max-budget-usd",
    "0.05",
    "--output-format",
    "json",
    "--effort",
    "low",
    "--system-prompt",
    claudeWeatherPrompt(config),
  ];
}

let active = false;
const starts: number[] = [];
/** Caller must already have verified the local browser administrator and approved installation fingerprint. */
export async function runInstalledAskQuestion(
  id: unknown,
  config: ParserRequest,
  context: AskRunnerAccess,
  options: Options = {},
) {
  if (id !== claudeId || !context.owner) throw new Error("This installed interpreter is not available.");
  const env = options.env ?? process.env;
  const binary = await (options.find ?? findKnown)(["claude"], env.PATH);
  const credential = env.REGARDLESS_ASK_CLAUDE_API_KEY;
  if (!binary || !validCredential(credential) || (await approvalReason(binary, context, options)))
    throw new Error("Claude Code is not ready for tool-free interpretation.");
  const input = JSON.stringify(config.input);
  if (input.length > (config.name === "weather_workflow_decision" ? 17_000 : 2_000)) throw new Error("Question exceeded its limit.");
  const now = Date.now();
  while (starts.length && starts[0]! <= now - 86_400_000) starts.shift();
  if (active || starts.length >= 30 || starts.filter((stamp) => stamp > now - 60_000).length >= (config.name === "weather_workflow_decision" ? 16 : 6))
    throw new Error("The installed interpreter is busy.");
  starts.push(now);
  active = true;
  try {
    const { stdout } = await (options.invoke ?? run)(binary.path, claudeQuestionArgs(config), input, credential);
    if (stdout.length > maxBytes) throw new Error("Interpreter response exceeded its limit.");
    return decodeClaudeWeatherResult(stdout);
  } finally {
    active = false;
  }
}
