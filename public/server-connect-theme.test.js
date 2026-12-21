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

// Both merge branches must survive: menu placement and immediate invitation pairing.
test("archive connection keeps menu placement and direct invitation pairing", () => {
  const connect = read("server-connect.js");
  expect(connect).toContain('"#home-forecast-menu .home-weather-options"');
  expect(connect).toContain('row.className = "forecast-menu-options server-connect-row"');
  expect(connect).toContain("forecastMenu.append(row)");
  expect(connect).toContain('entry.className = "server-connect-inline"');
  expect(connect).toContain("document.body.append(entry)");
  expect(connect).toContain("buildPanel(fab, direct)");
  expect(connect).toContain("list.replaceChildren(pairForm(direct, status, panel))");
});
