import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name) => readFileSync(new URL("./" + name, import.meta.url), "utf8");

test("server connection panel follows the active appearance theme", () => {
  const css = read("server-connect.css");
  expect(css).toContain("var(--theme-paper, var(--home-surface");
  expect(css).toContain("var(--theme-dark, var(--home-text");
  expect(css).toContain("var(--theme-line, var(--home-border");
  expect(css).not.toContain("background: #132334");
});

test("online server rows connect with an authenticator code in place", () => {
  const connect = read("server-connect.js"),
    protocol = read("server-connection.js");
  expect(protocol).toMatch(/if \(!\/\^\\d\{6\}\$\/\.test\(otp\)\)/);
  expect(connect).toContain('otp.autocomplete = "one-time-code"');
  expect(connect).toContain('otp.inputMode = "numeric"');
  expect(connect).toContain('otp.placeholder = "Authenticator code"');
  expect(connect).not.toContain('"Open sync"');
  expect(connect).toContain("connectHere({ ...parts, otp: otp.value }");
  expect(connect).not.toContain("location.href =");
  expect(connect).not.toContain("goToSync");
});

test("weather sync page loads the stored appearance theme", () => {
  const sync = read("browser-weather-sync.html");
  expect(sync).toContain('src="./appearance.js"');
  expect(sync).toContain("background: var(--theme-paper)");
  expect(sync).toContain("background: var(--theme-dark)");
  expect(sync).not.toContain("background: #101b29");
});

test("archive setup stays in page flow and opens only from settings or an invitation", () => {
  const connect = read("server-connect.js");
  const css = read("server-connect.css");
  expect(connect).toContain('document.getElementById("home-forecast-menu")');
  expect(connect).toContain("options.append(row)");
  expect(connect).toContain('document.createElement("section")');
  expect(connect).not.toContain("showModal(");
  expect(connect).not.toContain('document.createElement("dialog")');
  expect(connect).not.toContain("server-fab");
  expect(css).not.toContain("position: fixed");
  expect(connect).toContain("if (direct) open(direct)");
  expect(connect).toContain("list.append(pairForm(invitation, status))");
});
