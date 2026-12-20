/** Bounded repository references for connected agents. This never lists the filesystem. */
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Kind = "doc" | "source";
type Entry = { path: string; kind: Kind; summary: string };
const maxWindowLines = 200;
const maxWindowBytes = 24 * 1024;
const maxFileBytes = 512 * 1024;

// Review each new file before exposing it. Never add directory patterns or deployment configuration.
const manifest: readonly Entry[] = [
  { path: "README.md", kind: "doc", summary: "Project goals, weather archive, and getting started." },
  { path: "docs/PUBLIC_WEATHER_REPORTS.md", kind: "doc", summary: "Public weather source discovery and unverified evidence references." },
  { path: "docs/AGENT_CODE_RELEASES.md", kind: "doc", summary: "Named agent identity and protected branch, review and release workflow." },
  { path: "docs/WEB_PUSH.md", kind: "doc", summary: "Opt-in push with app images, actions, and provider limits." },
  { path: "docs/PERSONAL_HOME.md", kind: "doc", summary: "Profile-specific Home, paired widget/layout tools, and artwork uploads." },
  { path: "docs/AGENT_QUICKSTART.md", kind: "doc", summary: "Connection setup and first useful requests for agents." },
  { path: "docs/AGENT_CONNECTIONS.md", kind: "doc", summary: "Supported agent connections, security boundaries, and examples." },
  { path: "docs/ANSWER_TOOLS.md", kind: "doc", summary: "Weather answer tools and how to call them." },
  { path: "docs/AI_ARCHITECTURE.md", kind: "doc", summary: "Provider-neutral agents, approvals, and durable execution." },
  { path: "docs/INSTALLED_AI.md", kind: "doc", summary: "Installed agent CLI workflows and approval behavior." },
  { path: "docs/EVENT_ARCHITECTURE.md", kind: "doc", summary: "Durable events, streams, replay cursors, and reconnects." },
  { path: "docs/EXPLORER.md", kind: "doc", summary: "Forecast explorer behavior and data provenance." },
  { path: "docs/FORECAST_CONFIDENCE.md", kind: "doc", summary: "Forecast comparison, confidence, and limitations." },
  { path: "docs/LOCAL_ARCHIVE.md", kind: "doc", summary: "Archive collection, timestamp semantics, and storage." },
  { path: "docs/SERVER_RENDERING.md", kind: "doc", summary: "Server-rendered pages and browser interaction boundaries." },
  { path: "src/api/WeatherApi.ts", kind: "source", summary: "Typed public weather API controller and request contracts." },
  { path: "src/domain/forecast.ts", kind: "source", summary: "Forecast data types, timestamps, and provenance contracts." },
  { path: "src/weather/explore.ts", kind: "source", summary: "Forecast explorer query assembly and dataset selection." },
  { path: "src/events/contracts.ts", kind: "source", summary: "Validated event and subscription contracts." },
  { path: "src/answer-tools/dispatch.ts", kind: "source", summary: "Shared answer tool inputs and dispatch." },
  { path: "src/answer-tools/mcp-bridge.ts", kind: "source", summary: "MCP discovery and read-only tool routing." },
  { path: "src/answer-tools/agent-mvp.ts", kind: "source", summary: "Connected agent capabilities and supported contracts." },
  { path: "src/answer-tools/history.ts", kind: "source", summary: "Weather history answer input and output types." },
  { path: "src/answer-tools/host-weather-model.ts", kind: "source", summary: "Optional local model selection and request bounds." },
  {
    path: "src/weather-reports/discovery.ts",
    kind: "source",
    summary: "Public report and photo discovery, query validation and source merging.",
  },
  { path: "src/answer-tools/history-plan.ts", kind: "source", summary: "Validating and executing forecast-history query plans." },
  {
    path: "src/answer-tools/agent-repo-reference.ts",
    kind: "source",
    summary: "Repository reference allowlist and bounded read contract.",
  },
  { path: "src/answer-tools/server-components.ts", kind: "source", summary: "Rendering supported answer UI components." },
  { path: "src/answer-tools/forecast-blend.ts", kind: "source", summary: "Comparing and blending forecast sources." },
  { path: "public/ai-tools.html", kind: "source", summary: "AI Tools page structure and browser controls." },
  { path: "public/ask.html", kind: "source", summary: "Weather chat page structure and accessible interfaces." },
  { path: "public/ask-forecast-views.js", kind: "source", summary: "In-chat comparison and forecast history views." },
];
const byPath = new Map(manifest.map((entry) => [entry.path, entry]));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** A safe, transport-independent status and message for one reference request. */
export class RepoReferenceError extends Error {
  override readonly name = "RepoReferenceError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function objectInput(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !keys.includes(key))) {
    throw new RepoReferenceError(400, "Invalid repository reference request.");
  }
  return { ...input };
}

/** List review-approved paths and their purpose without scanning the checkout. */
export function listRepoReference(input: unknown = undefined) {
  const { kind } = input === undefined ? {} : objectInput(input, ["kind"]);
  if (kind !== undefined && kind !== "doc" && kind !== "source") {
    throw new RepoReferenceError(400, "Kind must be doc or source.");
  }
  return {
    files: manifest.filter((entry) => kind === undefined || entry.kind === kind).map((entry) => ({ ...entry })),
    maxWindowLines,
    maxWindowBytes,
  };
}

function lineNumber(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new RepoReferenceError(400, "Line numbers must be positive integers.");
  }
  return value;
}

function unavailable(): RepoReferenceError {
  return new RepoReferenceError(404, "Repository reference is unavailable.");
}

async function verifiedFile(path: string) {
  const root = await realpath(repoRoot);
  const segments = path.split("/");
  let target = root;
  for (let index = 0; index < segments.length - 1; index++) {
    const segment = segments[index];
    if (segment === undefined) throw unavailable();
    target = join(target, segment);
    const info = await lstat(target);
    if (!info.isDirectory() || info.isSymbolicLink()) throw unavailable();
  }
  const name = segments.at(-1);
  if (!name) throw unavailable();
  target = join(target, name);
  const info = await lstat(target);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (await realpath(target)) !== target) {
    throw unavailable();
  }
  return { target, info };
}

async function repositoryText(path: string): Promise<string> {
  try {
    const { target, info } = await verifiedFile(path);
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino) {
        throw unavailable();
      }
      if (opened.size > maxFileBytes) throw new RepoReferenceError(413, "Repository reference is too large.");
      const bytes = Buffer.alloc(maxFileBytes + 1);
      let size = 0;
      while (size < bytes.length) {
        const { bytesRead } = await handle.read(bytes, size, bytes.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > maxFileBytes) throw new RepoReferenceError(413, "Repository reference is too large.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
      if (text.includes("\0")) throw unavailable();
      return text;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof RepoReferenceError) throw error;
    // Filesystem errors and invalid encoding never leak the absolute checkout path.
    throw unavailable();
  }
}

/** Read a 1-based inclusive window from exactly one reviewed path. */
export async function readRepoReference(input: unknown) {
  const { path, startLine, endLine } = objectInput(input, ["path", "startLine", "endLine"]);
  if (typeof path !== "string") throw new RepoReferenceError(400, "A repository reference path is required.");
  const entry = byPath.get(path);
  if (!entry) throw unavailable();
  const start = lineNumber(startLine, 1);
  const end = lineNumber(endLine, Number.MAX_SAFE_INTEGER);
  if (end < start) throw new RepoReferenceError(400, "End line must not precede start line.");
  const source = await repositoryText(entry.path);
  const lines = source ? source.split(/\r\n|\n|\r/) : [];
  if (lines.at(-1) === "") lines.pop();
  if (start > lines.length) throw new RepoReferenceError(416, "Start line is outside the file.");
  const requestedEnd = Math.min(end, lines.length);
  const maximumEnd = Math.min(requestedEnd, start + maxWindowLines - 1);
  const page: string[] = [];
  let size = 0;
  for (const line of lines.slice(start - 1, maximumEnd)) {
    size += Buffer.byteLength(line) + (page.length > 0 ? 1 : 0);
    if (size > maxWindowBytes) break;
    page.push(line);
  }
  if (!page.length) throw new RepoReferenceError(413, "One source line exceeds the response limit.");
  const last = start + page.length - 1;
  return {
    ...entry,
    startLine: start,
    endLine: last,
    totalLines: lines.length,
    text: page.join("\n"),
    ...(last < requestedEnd ? { nextStartLine: last + 1 } : {}),
  };
}
