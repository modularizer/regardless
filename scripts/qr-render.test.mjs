import assert from "node:assert/strict";
import { test } from "node:test";
import { openQrPage, openSetupPage, qrMatrix, qrSvg, renderTerminalQr } from "./qr-render.mjs";

test("renders a QR matrix, terminal blocks, and inline SVG", () => {
  const text = "https://modularizer.github.io/regardless/browser-weather-sync.html#server=https%3A%2F%2Fhub.example&token=abc";
  const matrix = qrMatrix(text);
  assert.equal(matrix.length > 20, true);
  assert.equal(matrix.length, matrix[0].length);
  assert.equal(matrix.flat().some(Boolean), true);
  const terminal = renderTerminalQr(text);
  assert.equal(/[█▀▄]/.test(terminal), true);
  const svg = qrSvg(text);
  const total = matrix.length + 8;
  assert.equal(svg.startsWith("<svg"), true);
  assert.equal(svg.includes(`viewBox="0 0 ${total} ${total}"`), true);
  assert.equal(svg.includes('<path d="M4 4h1v1h-1z'), true);
});

test("writes a self-contained local QR page without opening a browser", () => {
  const text = "https://example.com/#token=private";
  const { file, html } = openQrPage(text, { open: false, filename: "regardless-qr-test.html" });
  assert.equal(file.endsWith("regardless-qr-test.html"), true);
  assert.equal(html.includes("<svg"), true);
  assert.equal(html.includes("token=private"), true);
});

test("writes one setup page with the authenticator QR and the connection QR", () => {
  const { html } = openSetupPage("otpauth://totp/Regardless:test?secret=ABC", "https://example.com/#token=private", {
    open: false,
    filename: "regardless-setup-test.html",
  });
  assert.equal(html.includes("Google Authenticator"), true);
  assert.equal(html.includes("Scan in Regardless"), true);
  assert.equal(html.includes("otpauth://totp/"), true);
  assert.equal(html.includes("https://example.com/#token=private"), true);
});
