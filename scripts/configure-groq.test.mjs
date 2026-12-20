import assert from "node:assert/strict";
import { mkdtemp, rm, stat, readFile, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { maybeConfigureGroqAtStartup, saveGroqKey, verifyGroqKey } from "./configure-groq.mjs";

const fixture = "gsk_only_a_fixture_key_not_real";

test("verifies access without generating any completion", async () => {
  const calls = [];
  await verifyGroqKey(fixture, async (url, options) => {
    calls.push([url, options]);
    return Response.json({ data: [{ id: "openai/gpt-oss-20b" }] });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://api.groq.com/openai/v1/models");
  assert.equal(calls[0][1].headers.Authorization, "Bearer " + fixture);
  assert.equal(calls[0][1].method, undefined);
  await assert.rejects(verifyGroqKey(fixture, async () => new Response(null, { status: 401 })), /didn’t accept/);
});

test("atomically saves with private permissions without removing other host settings", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-setup-"));
  try {
    const path = join(cwd, ".env");
    await writeFile(path, "# Owner settings\r\nPORT=3001\r\nREGARDLESS_GROQ_API_KEY=old\r\nREGARDLESS_GROQ_API_KEY=older\r\n");
    await saveGroqKey(fixture, cwd);
    assert.equal(await readFile(path, "utf8"), "# Owner settings\r\nPORT=3001\r\nREGARDLESS_GROQ_API_KEY=" + fixture + "\r\n");
    assert.equal((await stat(path)).mode & 0o077, 0);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("refuses to change a symlinked environment file", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-link-"));
  try {
    const elsewhere = join(cwd, "other");
    await writeFile(elsewhere, "keep me");
    await symlink(elsewhere, join(cwd, ".env"));
    await assert.rejects(saveGroqKey(fixture, cwd));
    assert.equal(await readFile(elsewhere, "utf8"), "keep me");
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("both opening a Groq page and pasting can happen during startup, even after the page was previously opened", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-start-"));
  const flow = [];
  try {
    const params = {
      cwd, env: {},
      input: { isTTY: true, setRawMode() {} },
      output: { isTTY: true, write: (note) => flow.push(note) },
      openPage: async () => { flow.push("browser kept existing tab"); return false; },
      readKey: async (_input, _output, allowSkip) => {
        assert.equal(allowSkip, true);
        return fixture;
      },
      verify: async (key) => { assert.equal(key, fixture); flow.push("verified"); },
    };
    assert.equal(await maybeConfigureGroqAtStartup(params), true);
    assert.equal(await readFile(join(cwd, ".env"), "utf8"), "REGARDLESS_GROQ_API_KEY=" + fixture + "\n");
    assert.equal(await maybeConfigureGroqAtStartup(params), false);
    assert.equal(flow.filter(item => item === "verified").length, 1);
    assert.equal(flow.includes("browser kept existing tab"), true);
    assert(!JSON.stringify(flow).includes(fixture));
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("can skip, or retry an invalid key, all without leaving normal startup", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-start-skip-"));
  const read = [];
  try {
    const common = {
      cwd, env: {},
      input: { isTTY: true, setRawMode() {} },
      output: { isTTY: true, write() {} },
      openPage: async () => false,
      readKey: async () => read.shift(),
      verify: async (key) => { if (key !== fixture) throw new Error("bad test key"); },
    };
    read.push("invalid", "");
    assert.equal(await maybeConfigureGroqAtStartup(common), false);
    await assert.rejects(readFile(join(cwd, ".env")), { code: "ENOENT" });
    read.push(fixture);
    assert.equal(await maybeConfigureGroqAtStartup(common), true);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
