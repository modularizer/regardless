import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHostSetupArgs, tunnelHostOrigin } from "./host-setup.mjs";

test("normalizes tunnel hostnames and rejects unsafe URLs", () => {
  assert.equal(tunnelHostOrigin("weather.example.com"), "https://weather.example.com");
  assert.equal(tunnelHostOrigin("https://weather.example.com/"), "https://weather.example.com");
  assert.equal(tunnelHostOrigin("http://127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(tunnelHostOrigin("http://weather.example.com"), null);
  assert.equal(tunnelHostOrigin("https://user:pass@weather.example.com"), null);
  assert.equal(tunnelHostOrigin(""), null);
});

test("parses host setup flags and rejects conflicting quick and host modes", () => {
  assert.deepEqual(parseHostSetupArgs(["--quick", "--open"]), { open: true, start: true, dev: false, mode: "quick" });
  const named = parseHostSetupArgs(["--host", "weather.example.com", "--token-file", "/tmp/token", "--site", "https://site.example/"]);
  assert.equal(named.host, "weather.example.com");
  assert.equal(named.tokenFile, "/tmp/token");
  assert.equal(named.site, "https://site.example/");
  assert.throws(() => parseHostSetupArgs(["--quick", "--host", "weather.example.com"]), /Use --host only/);
});
