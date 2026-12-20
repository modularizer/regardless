/** Find known executable names on the app server's PATH; never launch them or open their files. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

export const installedAiCatalog = [
  { id: "codex", label: "Codex" },
  { id: "claude", label: "Claude Code" },
  { id: "gemini", label: "Gemini CLI" },
] as const;

export type InstalledAiId = (typeof installedAiCatalog)[number]["id"];
export type DiscoveredAi = (typeof installedAiCatalog)[number] & { fingerprint: string };

async function identity(candidate: string): Promise<string | undefined> {
  try {
    const resolved = await realpath(candidate);
    const entry = await stat(resolved, { bigint: true });
    if (!entry.isFile()) return undefined;
    await access(resolved, constants.X_OK);
    // A change to the binary or resolved target needs a fresh operator review.
    return createHash("sha256")
      .update([resolved, entry.dev, entry.ino, entry.mode, entry.size, entry.mtimeNs, entry.ctimeNs].join("\0"))
      .digest("hex");
  } catch (error) {
    if (error instanceof Error && "code" in error && ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].some((code) => error.code === code))
      return undefined;
    throw error;
  }
}

export async function discoverInstalledAi(path = process.env.PATH ?? ""): Promise<DiscoveredAi[]> {
  const dirs = [...new Set(path.split(delimiter).filter(isAbsolute))].slice(0, 128);
  const matches = await Promise.all(
    installedAiCatalog.map(async (tool) => {
      for (const directory of dirs) {
        const fingerprint = await identity(join(directory, tool.id));
        if (fingerprint) return { ...tool, fingerprint };
      }
      return undefined;
    }),
  );
  return matches.filter((tool): tool is DiscoveredAi => tool !== undefined);
}
