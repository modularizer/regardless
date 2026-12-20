/** Verify the repository reference allowlist, bounds, and real filesystem fences. */
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listRepoReference, readRepoReference, RepoReferenceError } from "./agent-repo-reference.js";

const mount = vi.hoisted(() => ({ actual: "", fixture: "" }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    realpath: (path: string) => fs.realpath(path === mount.actual && mount.fixture ? mount.fixture : path),
  };
});
mount.actual = fileURLToPath(new URL("../..", import.meta.url));
const cleanups: string[] = [];
async function fixture(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "repo-reference-test-"));
  cleanups.push(directory);
  return directory;
}
afterEach(async () => {
  mount.fixture = "";
  await Promise.all(cleanups.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("agent repository references", () => {
  it("lists docs and source by kind and reads actual repository files without a cwd dependency", async () => {
    const docs = listRepoReference({ kind: "doc" });
    expect(docs.files.every((file) => file.kind === "doc")).toBe(true);
    expect(docs.files.map((file) => file.path)).toContain("docs/AGENT_QUICKSTART.md");
    expect(listRepoReference({ kind: "source" }).files.map((file) => file.path)).toContain("src/api/WeatherApi.ts");
    expect(await readRepoReference({ path: "README.md", startLine: 1, endLine: 1 })).toMatchObject({
      path: "README.md",
      startLine: 1,
      endLine: 1,
      text: "# Regardless",
    });
    expect(listRepoReference({}).files.every(({ path }) => !path.startsWith("/"))).toBe(true);
  });

  it.each([
    ".env",
    ".git/config",
    "node_modules/package.json",
    "./README.md",
    "../README.md",
    "docs/../README.md",
    "docs//ANSWER_TOOLS.md",
    "/README.md",
    "https://example.test/README.md",
    "docs%2FANSWER_TOOLS.md",
    "src/answer-tools/agent-gateway.ts",
    "README.md\0",
    "readme.md",
  ])("refuses unlisted or noncanonical path %s", async (path) => {
    await expect(readRepoReference({ path })).rejects.toMatchObject({ name: "RepoReferenceError", status: 404 });
  });

  it("validates untrusted input and line bounds", async () => {
    expect(() => listRepoReference({ kind: "secret" })).toThrow(RepoReferenceError);
    for (const input of [
      null,
      ["README.md"],
      { path: 9 },
      { path: "README.md", extra: "yes" },
      { path: "README.md", startLine: "1" },
      { path: "README.md", startLine: 1.5 },
      { path: "README.md", startLine: 2, endLine: 1 },
      { path: "README.md", endLine: 0 },
    ]) {
      await expect(readRepoReference(input)).rejects.toMatchObject({ status: 400 });
    }
    await expect(readRepoReference({ path: "README.md", startLine: Number.MAX_SAFE_INTEGER })).rejects.toMatchObject({ status: 416 });
  });

  it("caps line and UTF-8 byte windows while providing the next line", async () => {
    const root = await fixture();
    mount.fixture = root;
    await writeFile(join(root, "README.md"), Array.from({ length: 260 }, (_, i) => `row ${i + 1}`).join("\r\n") + "\r\n");
    const rows = await readRepoReference({ path: "README.md", startLine: 5 });
    expect(rows).toMatchObject({ startLine: 5, endLine: 204, nextStartLine: 205, totalLines: 260 });
    expect(rows.text.split("\n").at(-1)).toBe("row 204");
    await writeFile(join(root, "README.md"), Array.from({ length: 80 }, () => "é".repeat(200)).join("\n"));
    const bytes = await readRepoReference({ path: "README.md" });
    expect(Buffer.byteLength(bytes.text)).toBeLessThanOrEqual(24 * 1024);
    expect(bytes.nextStartLine).toBeDefined();
    await writeFile(join(root, "README.md"), "x".repeat(25 * 1024));
    await expect(readRepoReference({ path: "README.md" })).rejects.toMatchObject({ status: 413 });
    await writeFile(join(root, "README.md"), "x".repeat(513 * 1024));
    await expect(readRepoReference({ path: "README.md" })).rejects.toMatchObject({ status: 413 });
  });

  it("fails closed for symlinked leaves or directories and non-regular files", async () => {
    const root = await fixture();
    const outside = await fixture();
    mount.fixture = root;
    const externalDoc = join(outside, "ANSWER_TOOLS.md");
    await writeFile(externalDoc, "outside checkout");
    await symlink(externalDoc, join(root, "README.md"));
    await expect(readRepoReference({ path: "README.md" })).rejects.toMatchObject({ status: 404 });
    await symlink(outside, join(root, "docs"), "dir");
    await expect(readRepoReference({ path: "docs/ANSWER_TOOLS.md" })).rejects.toMatchObject({
      status: 404,
      message: "Repository reference is unavailable.",
    });
    await mkdir(join(root, "public", "ask.html"), { recursive: true });
    await expect(readRepoReference({ path: "public/ask.html" })).rejects.toMatchObject({ status: 404 });
  });
});
