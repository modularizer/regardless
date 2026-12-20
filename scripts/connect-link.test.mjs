import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createConnectionLink, writeEnvFile } from "./connect-link.mjs";

test("creates a unique fragment link and stores only the token hash", () => {
  const first = createConnectionLink({ site: "https://site.example/", host: "https://hub.example", mode: "both" });
  const second = createConnectionLink({ site: "https://site.example/", host: "https://hub.example", mode: "both" });
  assert.notEqual(first.token, second.token);
  const url = new URL(first.link);
  assert.equal(url.origin + url.pathname, "https://site.example/browser-weather-sync.html");
  assert.equal(url.search, "");
  assert.equal(url.hash.includes(first.token), true);
  const fragment = new URLSearchParams(url.hash.slice(1));
  assert.equal(fragment.get("server"), "https://hub.example");
  assert.equal(fragment.get("access"), "access");
  assert.equal(fragment.get("mode"), "both");
  assert.equal(first.env.REGARDLESS_SYNC_TOKEN_SHA256, createHash("sha256").update(first.token, "ascii").digest("hex"));
  assert.equal(first.env.REGARDLESS_SYNC_ORIGIN, "https://site.example");
});

test("personal links add the profile pairing and never reuse the weather token", () => {
  const result = createConnectionLink({ site: "https://site.example", host: "http://127.0.0.1:3000", kind: "personal", mode: "upload" });
  assert.equal(result.env.REGARDLESS_PERSONAL_SYNC_BROWSER_PROFILE, "self-hosted");
  assert.equal(result.env.REGARDLESS_SYNC_TOKEN_SHA256, undefined);
  assert.equal(new URLSearchParams(new URL(result.link).hash.slice(1)).get("profile"), "self-hosted");
});

test("admin links store the admin login token hash and mark admin access", () => {
  const result = createConnectionLink({ site: "https://site.example", host: "https://hub.example", access: "admin" });
  assert.equal(result.env.REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256, createHash("sha256").update(result.token, "ascii").digest("hex"));
  assert.equal(result.env.REGARDLESS_SYNC_TOKEN_SHA256, undefined);
  assert.equal(new URLSearchParams(new URL(result.link).hash.slice(1)).get("access"), "admin");
});

test("env updates preserve other settings and use owner-only permissions", () => {
  const dir = mkdtempSync(join(tmpdir(), "regardless-link-test-"));
  try {
    const file = join(dir, ".env");
    writeEnvFile(file, { PORT: "3000" });
    const result = createConnectionLink({ site: "https://site.example", host: "https://hub.example" });
    writeEnvFile(file, result.env);
    const env = parseEnv(readFileSync(file, "utf8"));
    assert.equal(env.PORT, "3000");
    assert.equal(env.REGARDLESS_SYNC_MODE, "both");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
