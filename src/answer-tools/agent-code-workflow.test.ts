import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAgentCodeWorkflow } from "./agent-code-workflow.js";

const env = { REGARDLESS_CODE_REPOSITORY: "owner/repo", REGARDLESS_CODE_TOKEN: "github_pat_" + "X".repeat(30) };
const base = "a".repeat(40);
const next = "b".repeat(40);
const tree = "c".repeat(40);
const source = "const value = 1\n";
const blob = createHash("sha1").update(`blob ${source.length}\0${source}`).digest("hex");
const branch = "regardless-user/" + createHash("sha256").update("one").digest("hex").slice(0, 16);
const path = "src/demo.ts";
const edit = { path, expectedSha: blob, find: "value = 1", replace: "value = 2" };

function fixture() {
  let head: string | null = null;
  let pr: unknown;
  let missingRules = false;
  let race = false;
  let symlink = false;
  const writes: Array<{ method: string; suffix: string; body: Record<string, unknown> }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    expect(String(url).startsWith("https://api.github.com/repos/owner/repo")).toBe(true);
    expect(init?.redirect).toBe("error");
    const suffix = decodeURIComponent(String(url).split("/repos/owner/repo")[1]!);
    const method = init?.method ?? "GET";
    const response = (json: unknown, status = 200) => Response.json(json, { status });
    if (method === "GET") {
      if (suffix === "") return response({ full_name: "owner/repo", default_branch: "main" });
      if (suffix.startsWith("/rules/branches/"))
        return response(missingRules ? [{ type: "deletion" }] : [{ type: "deletion" }, { type: "non_fast_forward" }]);
      if (suffix === "/git/ref/heads/main") return response({ ref: "refs/heads/main", object: { sha: base } });
      if (suffix.startsWith("/git/ref/heads/regardless-user/"))
        return head && suffix.endsWith(branch) ? response({ ref: "refs/heads/" + branch, object: { sha: head } }) : response({}, 404);
      if (suffix.startsWith("/git/commits/")) return response({ tree: { sha: tree } });
      if (suffix.startsWith("/git/trees/"))
        return response({
          truncated: false,
          tree: [
            { path: "src", mode: "040000", type: "tree", sha: tree },
            { path: "demo.ts", mode: symlink ? "120000" : "100644", type: "blob", size: source.length, sha: blob },
          ],
        });
      if (suffix === "/git/blobs/" + blob)
        return response({ sha: blob, encoding: "base64", size: source.length, content: Buffer.from(source).toString("base64") });
      if (suffix.startsWith("/pulls?")) return response(pr ? [pr] : []);
      throw Error("Unexpected route " + suffix);
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    writes.push({ method, suffix, body });
    if (suffix === "/git/trees") return response({ sha: tree });
    if (suffix === "/git/commits") {
      if (race) head = "d".repeat(40);
      return response({ sha: next });
    }
    if (suffix === "/git/refs" || suffix === "/git/refs/heads/" + branch) {
      head = String(body.sha);
      return response({});
    }
    if (suffix === "/pulls" || suffix === "/pulls/17") {
      pr = { state: "open", draft: true, number: 17, head: { ref: branch, repo: { full_name: "owner/repo" } }, base: { ref: "main" } };
      return response(pr);
    }
    throw Error("Unexpected mutation");
  };
  return {
    flow: createAgentCodeWorkflow({ env, fetchImpl })!,
    writes,
    race: () => {
      race = true;
    },
    removeRule: () => {
      missingRules = true;
    },
    symlink: () => {
      symlink = true;
    },
  };
}

describe("owner-gated agent code workflow", () => {
  it("requires both host envs and an exact owner/repo", () => {
    expect(createAgentCodeWorkflow({ env: {} })).toBeNull();
    expect(createAgentCodeWorkflow({ env: { ...env, REGARDLESS_CODE_REPOSITORY: "evil.com/../other/repo" } })).toBeNull();
  });

  it("isolates profile branches and opens/reuses one draft", async () => {
    const { flow, writes } = fixture();
    await expect(flow.inspect("one", [path])).resolves.toMatchObject({
      base: "main",
      branch,
      tip: base,
      files: [{ path, sha: blob, text: source }],
    });
    expect(writes).toHaveLength(0);
    const input = { summary: "Edit demo", edits: [edit], expectedTip: base };
    await expect(flow.apply("one", input)).resolves.toEqual({ branch, tip: next });
    await expect(flow.inspect("two", [path])).resolves.toMatchObject({ tip: base });
    expect(writes.at(-1)?.body).toEqual({ ref: "refs/heads/" + branch, sha: next });
    await flow.apply("one", { ...input, expectedTip: next });
    expect(writes.at(-1)).toEqual({ method: "PATCH", suffix: "/git/refs/heads/" + branch, body: { force: false, sha: next } });
    const draft = { title: "Edit demo", body: "Review requested", expectedTip: next };
    await expect(flow.openDraft("one", draft)).resolves.toEqual({
      url: "https://github.com/owner/repo/pull/17",
      number: 17,
      reused: false,
    });
    expect(writes.at(-1)?.body).toMatchObject({ base: "main", head: branch, draft: true });
    await expect(flow.openDraft("one", draft)).resolves.toMatchObject({ reused: true });
    expect(writes.at(-1)?.suffix).toBe("/pulls/17");
  });

  it("denies stale tips/blobs, unsafe paths, symlinks and missing branch rules", async () => {
    const { flow, writes, symlink, removeRule } = fixture();
    const input = { summary: "Edit demo", edits: [edit], expectedTip: base };
    await expect(flow.apply("one", { ...input, expectedTip: next })).rejects.toThrow("tip changed");
    await expect(flow.apply("one", { ...input, edits: [{ ...edit, expectedSha: next }] })).rejects.toThrow("File changed");
    for (const denied of [".github/workflows/build.ts", "src/../deploy.js", "src/a.secrets.ts", "public/logo.glb"]) {
      await expect(flow.inspect("one", [denied])).rejects.toThrow("ordinary source");
    }
    expect(writes).toHaveLength(0);
    await flow.apply("one", input);
    const previousWrites = writes.length;
    removeRule();
    await expect(flow.apply("one", { ...input, expectedTip: next })).rejects.toThrow("require active deletion and force-push protections");
    symlink();
    await expect(flow.inspect("one", [path])).rejects.toThrow("Unsafe source blob");
    expect(writes).toHaveLength(previousWrites);
  });

  it("does not update the ref when the head changes during object creation", async () => {
    const { flow, writes, race } = fixture();
    race();
    await expect(flow.apply("one", { summary: "Edit demo", expectedTip: base, edits: [edit] })).rejects.toThrow("tip changed");
    expect(writes.map((w) => w.suffix)).toEqual(["/git/trees", "/git/commits"]);
  });
});
