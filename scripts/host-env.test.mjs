import assert from "node:assert/strict";
import { test } from "vitest";
import { parseHostEnv } from "./host-env.mjs";

test("older Node parses ordinary host configuration without expanding shell commands", () => {
  const picked = parseHostEnv([
    "# Settings", 'export REGARDLESS_GROQ_API_KEY="local-key"', "WEB_PUSH_VAPID_PRIVATE_KEY=abc_23 # comment",
    "REGARDLESS_AUTO_QWEN=0", 'OTHER="first line', "REGARDLESS_AUTO_QWEN=1", 'last line"',
    "PORT=3000", 'PLAIN="$(uname)"',
  ].join("\n"), null);
  assert.equal(picked.REGARDLESS_GROQ_API_KEY, "local-key");
  assert.equal(picked.WEB_PUSH_VAPID_PRIVATE_KEY, "abc_23");
  assert.equal(picked.REGARDLESS_AUTO_QWEN, "0");
  assert.equal(picked.PORT, "3000");
  assert.equal(picked.PLAIN, "$(uname)");
  assert.throws(() => parseHostEnv('PORT="closed?', null), /Unclosed/);
});
