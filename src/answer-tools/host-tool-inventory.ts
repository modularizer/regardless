/** Optional host launcher inventory. It cannot grant execution or reveal host paths. */
import { constants } from "node:fs";
import { open } from "node:fs/promises";

const mount = "/run/regardless-host-tool-inventory/tools.json";
const max = 512;
const accepted = new Set(["host-claude-code", "host-codex-cli", "host-freebuff", "host-kilo", "host-freepi"]);

export function parseHostToolInventory(text: string): ReadonlySet<string> {
  if (Buffer.byteLength(text) > max) return new Set();
  try {
    const data: unknown = JSON.parse(text);
    if (
      !data ||
      typeof data !== "object" ||
      !("version" in data) ||
      data.version !== 1 ||
      !("tools" in data) ||
      !Array.isArray(data.tools) ||
      data.tools.length > accepted.size ||
      Object.keys(data).length !== 2
    )
      return new Set();
    const tools = new Set<string>();
    for (const id of data.tools as unknown[]) {
      if (typeof id !== "string" || !accepted.has(id) || tools.has(id)) return new Set();
      tools.add(id);
    }
    return tools;
  } catch {
    return new Set();
  }
}

export function parseHostToolIds(value: string): ReadonlySet<string> {
  if (value === "-" || value.length > max) return new Set();
  return parseHostToolInventory(JSON.stringify({ version: 1, tools: value.split(",") }));
}

export async function detectedHostTools(path = mount, launcherIds = process.env.REGARDLESS_DETECTED_HOST_AI): Promise<ReadonlySet<string>> {
  if (launcherIds) return parseHostToolIds(launcherIds);
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const entry = await file.stat();
      if (!entry.isFile() || entry.size > max) return new Set();
      const buffer = Buffer.alloc(max + 1);
      // Limit the read even if the file is externally modified after the size check.
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      return parseHostToolInventory(buffer.toString("utf8", 0, bytesRead));
    } finally {
      await file.close();
    }
  } catch {
    // No manifest in direct Compose, browser-only installs, or failed inventory refresh.
    return new Set();
  }
}
