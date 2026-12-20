import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name) => readFileSync(new URL("./" + name, import.meta.url), "utf8");

test("server connection panel follows the active appearance theme", () => {
  const connect = read("server-connect.js");
  expect(connect).toContain("var(--theme-paper, var(--home-surface");
  expect(connect).toContain("var(--theme-dark, var(--home-text");
  expect(connect).toContain("var(--theme-line, var(--home-border");
  expect(connect).not.toContain("background: #132334");
});

test("online server action starts OTP pairing instead of opening an unpaired sync page", () => {
  const connect = read("server-connect.js");
  const listAction = connect.slice(connect.indexOf("const use = document.createElement"));
  expect(listAction).toContain('use.textContent = "Pair and sync"');
  expect(listAction).toMatch(/use\.onclick = \(\) => \{[\s\S]*?location\.href = pairSyncUrl\(origin\);/);
});

test("weather sync page loads the stored appearance theme", () => {
  const sync = read("browser-weather-sync.html");
  expect(sync).toContain('src="./appearance.js"');
  expect(sync).toContain("background: var(--theme-paper)");
  expect(sync).toContain("background: var(--theme-dark)");
  expect(sync).not.toContain("background: #101b29");
});
