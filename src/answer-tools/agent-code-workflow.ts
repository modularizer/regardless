import { createHash } from "node:crypto";

type Json = Record<string, unknown>;
type WorkflowOptions = { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch };
type FileEdit = { path: string; expectedSha: string; find: string; replace: string };
type ApplyInput = { expectedTip: string; summary: string; edits: FileEdit[] };
type DraftInput = { expectedTip: string; title: string; body: string };
const shaPattern = /^[0-9a-f]{40}$/;
const maxFiles = 6;
const blobMax = 32_768;

function fail(message: string): never {
  throw new Error(message);
}
function record(value: unknown): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail("Unexpected GitHub response");
  return value as Json;
}
function sha(value: unknown): string {
  if (typeof value !== "string" || !shaPattern.test(value)) fail("Invalid git object SHA");
  return value;
}
function sourcePath(path: unknown): string {
  if (
    typeof path !== "string" ||
    path.length > 160 ||
    !/^(src|public)\/(?:[a-z0-9][a-z0-9_-]*\/){0,4}[a-z0-9][a-z0-9_.-]*\.(?:tsx?|jsx?|css|html)$/i.test(path) ||
    /(?:^|[/_.-])(?:secrets?|credentials?|tokens?|config|settings|workflows?|deploy|migrations?)(?:[/_.-]|$)/i.test(path) ||
    path.includes("..")
  )
    fail("Only ordinary source files under src/ or public/ are allowed");
  return path;
}
function ordinaryText(value: unknown, limit: number): string {
  if (
    typeof value !== "string" ||
    Buffer.byteLength(value) > limit ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value) ||
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9_-]{25,})\b/.test(
      value,
    )
  )
    fail("Source or text exceeds allowed limits");
  return value;
}
async function limitedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) fail("Missing GitHub response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1_000_000) fail("GitHub response exceeds limit");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export function createAgentCodeWorkflow({ env = process.env, fetchImpl = fetch }: WorkflowOptions = {}) {
  const repository = env.REGARDLESS_CODE_REPOSITORY;
  const token = env.REGARDLESS_CODE_TOKEN;
  if (
    !repository ||
    !/^[a-z0-9][a-z0-9-]{0,38}\/[-a-z0-9_.]{1,100}$/i.test(repository) ||
    /\/(?:\.|\.\.)$/.test(repository) ||
    !token ||
    !/^[a-zA-Z0-9_]{20,400}$/.test(token)
  )
    return null;
  const prefix = "https://api.github.com/repos/" + repository;
  const active = new Set<string>();
  function branchFor(profileId: string) {
    if (typeof profileId !== "string" || profileId.length < 1 || profileId.length > 160) fail("Verified profile required");
    return "regardless-user/" + createHash("sha256").update(profileId).digest("hex").slice(0, 16);
  }
  function context(branch: string) {
    const signal = AbortSignal.timeout(15_000);
    async function rest(path: string, method = "GET", body?: Json, missing = false): Promise<unknown> {
      let response: Response;
      try {
        response = await fetchImpl(prefix + path, {
          method,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: "error",
          signal,
          headers: {
            authorization: "Bearer " + token,
            accept: "application/vnd.github+json",
            "content-type": "application/json",
            "x-github-api-version": "2022-11-28",
          },
        });
        if (response.status === 404 && missing) return null;
        if (!response.ok) return fail("GitHub request failed (" + response.status + ")");
      } catch (error) {
        if (error instanceof Error && /^GitHub request failed \(\d+\)$/.test(error.message)) throw error;
        return fail("GitHub request unavailable");
      }
      try {
        return await limitedJson(response);
      } catch {
        return fail("Invalid or oversized GitHub response");
      }
    }
    async function ref(name: string, missing = false) {
      const response = await rest("/git/ref/heads/" + name.split("/").map(encodeURIComponent).join("/"), "GET", undefined, missing);
      if (response === null) return null;
      const row = record(response);
      if (row.ref !== "refs/heads/" + name) fail("GitHub returned an unexpected branch");
      return sha(record(row.object).sha);
    }
    async function snapshot() {
      const repo = record(await rest(""));
      const base = repo.default_branch;
      if (
        typeof repo.full_name !== "string" ||
        repo.full_name.toLowerCase() !== repository!.toLowerCase() ||
        typeof base !== "string" ||
        !/^[a-z0-9_/-]{1,120}$/i.test(base) ||
        base.toLowerCase().startsWith("regardless-user/")
      )
        fail("Unsupported GitHub repository or default branch");
      const [baseTip, branchTip] = await Promise.all([ref(base), ref(branch, true)]);
      if (!baseTip) return fail("GitHub default branch not found");
      return { base, baseTip, branchTip, tip: branchTip ?? baseTip };
    }
    async function treeOf(commit: string) {
      return sha(record(record(await rest("/git/commits/" + commit)).tree).sha);
    }
    async function file(tree: string, path: string) {
      const parts = path.split("/");
      for (let index = 0; index < parts.length; index++) {
        const data = record(await rest("/git/trees/" + tree));
        if (data.truncated !== false || !Array.isArray(data.tree)) fail("GitHub tree is unavailable or truncated");
        const entry = data.tree.map(record).find((row) => row.path === parts[index]);
        if (!entry) return fail("Source file is not present");
        tree = sha(entry.sha);
        if (index < parts.length - 1 && (entry.mode !== "040000" || entry.type !== "tree")) fail("Unsafe source directory");
        if (
          index === parts.length - 1 &&
          (entry.mode !== "100644" || entry.type !== "blob" || typeof entry.size !== "number" || entry.size > blobMax || entry.size < 0)
        )
          fail("Unsafe source blob");
      }
      const data = record(await rest("/git/blobs/" + tree));
      if (data.sha !== tree || data.encoding !== "base64" || typeof data.content !== "string" || data.content.length > 46_000)
        fail("Invalid source blob");
      const bytes = Buffer.from(data.content, "base64");
      const actual = createHash("sha1")
        .update("blob " + bytes.length + "\0")
        .update(bytes)
        .digest("hex");
      if (actual !== tree || data.size !== bytes.length) fail("GitHub blob integrity mismatch");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        return fail("Source is not UTF-8");
      }
      return { path, sha: tree, text: ordinaryText(text, blobMax) };
    }
    async function assertWritableBranch() {
      const rules = await rest("/rules/branches/" + encodeURIComponent(branch));
      if (
        !Array.isArray(rules) ||
        !["deletion", "non_fast_forward"].every((type) =>
          rules.some((rule) => rule && typeof rule === "object" && "type" in rule && rule.type === type),
        )
      )
        fail("Agent branches require active deletion and force-push protections");
    }
    return { rest, snapshot, treeOf, file, assertWritableBranch, ref };
  }
  async function mutation<T>(profileId: string, run: (branch: string, ctx: ReturnType<typeof context>) => Promise<T>) {
    const branch = branchFor(profileId);
    if (active.has(branch) || active.size >= 4) fail("Agent code workflow busy");
    active.add(branch);
    try {
      return await run(branch, context(branch));
    } finally {
      active.delete(branch);
    }
  }
  return {
    async inspect(profileId: string, paths: string[]) {
      const branch = branchFor(profileId);
      if (!Array.isArray(paths) || paths.length < 1 || paths.length > maxFiles) fail("Provide one to six source paths");
      const safePaths = [...new Set(paths.map(sourcePath))];
      const ctx = context(branch);
      const { base, tip } = await ctx.snapshot();
      const tree = await ctx.treeOf(tip);
      const files = await Promise.all(safePaths.map((path) => ctx.file(tree, path)));
      return { repository, branch, base, tip, files };
    },
    async apply(profileId: string, input: ApplyInput) {
      const expected = sha(input.expectedTip);
      const summary = ordinaryText(input.summary, 150).trim();
      if (!summary || summary.includes("\n") || !Array.isArray(input.edits) || input.edits.length < 1 || input.edits.length > maxFiles)
        fail("Provide summary and one to six edits");
      const edits = input.edits.map((edit) => ({
        path: sourcePath(edit.path),
        expected: sha(edit.expectedSha),
        find: ordinaryText(edit.find, 8_192),
        replace: ordinaryText(edit.replace, 8_192),
      }));
      if (new Set(edits.map((e) => e.path)).size !== edits.length) fail("Only one edit per file per request");
      return mutation(profileId, async (branch, ctx) => {
        await ctx.assertWritableBranch();
        const state = await ctx.snapshot();
        if (state.tip !== expected) fail("Branch tip changed; inspect again");
        const tree = await ctx.treeOf(state.tip);
        const changes = await Promise.all(
          edits.map(async (edit) => {
            const current = await ctx.file(tree, edit.path);
            const index = current.text.indexOf(edit.find);
            if (
              current.sha !== edit.expected ||
              !edit.find ||
              index < 0 ||
              current.text.indexOf(edit.find, index + 1) !== -1 ||
              edit.find === edit.replace
            )
              fail("File changed or replacement is not unique");
            const content = ordinaryText(
              current.text.slice(0, index) + edit.replace + current.text.slice(index + edit.find.length),
              blobMax,
            );
            return { path: edit.path, mode: "100644", type: "blob", content };
          }),
        );
        const nextTree = sha(record(await ctx.rest("/git/trees", "POST", { base_tree: tree, tree: changes })).sha);
        const tip = sha(record(await ctx.rest("/git/commits", "POST", { message: summary, tree: nextTree, parents: [state.tip] })).sha);
        await ctx.assertWritableBranch();
        const latest = await ctx.snapshot();
        if (latest.tip !== expected || latest.branchTip !== state.branchTip || latest.base !== state.base)
          fail("Branch tip changed; inspect again");
        if (state.branchTip === null) await ctx.rest("/git/refs", "POST", { ref: "refs/heads/" + branch, sha: tip });
        else await ctx.rest("/git/refs/heads/" + branch, "PATCH", { sha: tip, force: false });
        if ((await ctx.ref(branch)) !== tip) fail("Branch update could not be verified");
        return { branch, tip };
      });
    },
    async openDraft(profileId: string, input: DraftInput) {
      const expected = sha(input.expectedTip);
      const title = ordinaryText(input.title, 120).trim();
      const body = ordinaryText(input.body, 2_000);
      if (!title || title.includes("\n")) fail("Provide a single-line draft title");
      return mutation(profileId, async (branch, ctx) => {
        const { base, tip, branchTip, baseTip } = await ctx.snapshot();
        if (!branchTip || tip !== expected || tip === baseTip) fail("No current branch changes to review");
        const query = new URLSearchParams({ state: "open", head: repository.split("/")[0] + ":" + branch, per_page: "2" });
        const rows = await ctx.rest("/pulls?" + query.toString());
        if (!Array.isArray(rows) || rows.length > 1) fail("Ambiguous pull requests for this branch");
        function pull(value: unknown) {
          const pr = record(value);
          const number = pr.number;
          if (
            pr.draft !== true ||
            pr.state !== "open" ||
            record(pr.base).ref !== base ||
            record(pr.head).ref !== branch ||
            record(record(pr.head).repo).full_name !== repository ||
            typeof number !== "number" ||
            !Number.isSafeInteger(number) ||
            number < 1
          )
            return fail("Existing pull request is not an eligible draft");
          return { number, url: "https://github.com/" + repository + "/pull/" + number };
        }
        const existing = rows.length ? pull(rows[0]) : null;
        if ((await ctx.ref(branch)) !== expected) fail("Branch tip changed; inspect again");
        const result = existing
          ? await ctx.rest("/pulls/" + existing.number, "PATCH", { title, body })
          : await ctx.rest("/pulls", "POST", { title, body, head: branch, base, draft: true });
        return { ...pull(result), reused: existing !== null };
      });
    },
  };
}
