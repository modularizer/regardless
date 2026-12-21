import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name) =>
  readFileSync(new URL("./" + name, import.meta.url), "utf8");

test("server connection panel follows the active appearance theme", () => {
  const css = read("server-connect.css");
  expect(css).toContain("var(--theme-paper, var(--home-surface");
  expect(css).toContain("var(--theme-dark, var(--home-text");
  expect(css).toContain("var(--theme-line, var(--home-border");
  expect(css).not.toContain("background: #132334");
});

test("online server rows accept a Google Authenticator code and pair directly", () => {
  const connect = read("server-connect.js");
  const listAction = connect.slice(
    connect.indexOf("async function pairWithOtp"),
  );
  expect(connect).toContain(
    'if (!/^\\d{6}$/.test(otp)) throw new Error("Enter the 6-digit code from Google Authenticator.");',
  );
  expect(listAction).toContain('otp.placeholder = "Authenticator code"');
  expect(listAction).toContain('otp.inputMode = "numeric"');
  expect(listAction).toContain('otp.autocomplete = "one-time-code"');
  expect(listAction).toContain("pairWithOtp(origin, otp.value)");
  expect(listAction).not.toContain('"Open sync"');
});

test("weather sync page loads the stored appearance theme", () => {
  const sync = read("browser-weather-sync.html");
  expect(sync).toContain('src="./appearance.js"');
  expect(sync).toContain("background: var(--theme-paper)");
  expect(sync).toContain("background: var(--theme-dark)");
  expect(sync).not.toContain("background: #101b29");
});
