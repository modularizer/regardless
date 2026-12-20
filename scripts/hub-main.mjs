/** Single-file hub entry: start the server and print a link that auto-connects the static client. */
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Set PORT from 1 to 65535.");
const site = process.env.REGARDLESS_STATIC_SITE_URL ?? "https://modularizer.github.io/regardless/";
const host = process.env.REGARDLESS_HUB_ORIGIN ?? (process.env.HUB_HOST === "0.0.0.0" ? "" : `http://127.0.0.1:${port}`);
if (!host) {
  console.error("Set REGARDLESS_HUB_ORIGIN to the public HTTPS origin that clients can reach.");
} else {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token, "ascii").digest("hex");
  process.env.REGARDLESS_SYNC_TOKEN_SHA256 = hash;
  process.env.REGARDLESS_SYNC_ORIGIN = new URL(site).origin;
  process.env.REGARDLESS_SYNC_MODE = "both";
  const link = new URL("browser-weather-sync.html", site.endsWith("/") ? site : site + "/");
  link.hash = new URLSearchParams({ server: host, token, access: "access", mode: "both", kind: "weather" }).toString();
  console.log("Open this private connection link to connect the static client:\n" + link.href);
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", link.href] : [link.href];
  try {
    const child = spawn(opener, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* Opening a browser is optional. */
  }
}
await import("../src/server/main.js");
