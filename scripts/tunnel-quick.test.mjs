import assert from "node:assert/strict";
import { test } from "node:test";
import { extractTryCloudflareUrl } from "./tunnel-quick.mjs";

test("finds the quick tunnel URL in cloudflared logs", () => {
  const log = "INF |  https://Brave-Test-Example.trycloudflare.com  |\nINF |  http://127.0.0.1:3000  |";
  assert.equal(extractTryCloudflareUrl(log), "https://brave-test-example.trycloudflare.com");
  assert.equal(extractTryCloudflareUrl("no tunnel here"), null);
});
