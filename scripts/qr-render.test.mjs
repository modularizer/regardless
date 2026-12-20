import assert from "node:assert/strict";
import { test } from "node:test";
import { openQrPage, qrMatrix, qrSvg, renderTerminalQr } from "./qr-render.mjs";

test("renders a QR matrix, terminal blocks, and inline SVG", () => {
  const text = "https://modularizer.github.io/regardless/browser-weather-sync.html#server=https%3A%2F%2Fhub.example&token=abc";
  const matrix = qrMatrix(text);
  assert.equal(matrix.length > 20, true);
  assert.equal(matrix.length, matrix[0].length);
  assert.equal(matrix.flat().some(Boolean), true);
  const terminal = renderTerminalQr(text);
  assert.equal(/[█▀▄]/.test(terminal), true);
  const svg = qrSvg(text);
  assert.equal(svg.startsWith("<svg"), true);
  assert.equal(svg.includes('<path d="M'), true);
});

test("writes a self-contained local QR page without opening a browser", () => {
  const text = "https://example.com/#token=private";
  const { file, html } = openQrPage(text, { open: false, filename: "regardless-qr-test.html" });
  assert.equal(file.endsWith("regardless-qr-test.html"), true);
  assert.equal(html.includes("<svg"), true);
  assert.equal(html.includes("token=private"), true);
});
