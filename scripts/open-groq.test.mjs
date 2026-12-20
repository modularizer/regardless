import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { groqKeyPage, groqOpener, maybeOpenGroq } from "./open-groq.mjs";

test("one launch for concurrent interactive startups, no repeated tabs", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-open-"));
  try {
    const calls = [];
    const input = { cwd, home: cwd, interactive: true, platform: "linux", env: { DISPLAY: ":0" },
      launch: async (...args) => { calls.push(args); return true; } };
    assert.deepEqual((await Promise.all([maybeOpenGroq(input), maybeOpenGroq(input)])).sort(), [false, true]);
    assert.equal(await maybeOpenGroq(input), false);
    assert.deepEqual(calls, [["xdg-open", groqKeyPage]]);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test("key in .env or process environment, CI, opt-out, SSH and headless sessions do not open Groq", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-skip-"));
  try {
    const base = { cwd, home: cwd, interactive: true, platform: "linux", env: { DISPLAY: ":0" }, launch: async () => assert.fail("unexpected browser") };
    await writeFile(join(cwd, ".env"), 'REGARDLESS_GROQ_API_KEY="a-dedicated-test-key"\n');
    assert.equal(await maybeOpenGroq(base), false);
    await unlinkEnv(cwd);
    for (const env of [{}, { CI: "true", DISPLAY: ":0" }, { SSH_CONNECTION: "fixture", DISPLAY: ":0" },
      { GROQ_API_KEY: "test-key", DISPLAY: ":0" }, { REGARDLESS_OPEN_GROQ: "0", DISPLAY: ":0" }])
      assert.equal(await maybeOpenGroq({ ...base, env }), false);
    assert.equal(groqOpener("darwin", {}, true), "open");
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
const unlinkEnv = cwd => rm(join(cwd, ".env"));

test("failed browser startup can be retried", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "regardless-groq-retry-"));
  try {
    const input = { cwd, home: cwd, platform: "linux", interactive: true, env: { WAYLAND_DISPLAY: "wayland-0" } };
    assert.equal(await maybeOpenGroq({ ...input, launch: async () => false }), false);
    assert.equal(await maybeOpenGroq({ ...input, launch: async () => true }), true);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
