/** Start the temporary Cloudflare quick tunnel and save its URL, pairing secret, and connection link. */
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createConnectionLink, writeEnvFile } from "./connect-link.mjs";
import { readHostEnv } from "./host-env.mjs";
import { openSetupPage, renderTerminalQr } from "./qr-render.mjs";
import { setupTunnel } from "./tunnel-setup.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));

/** Pull the random public URL from cloudflared log text. */
export function extractTryCloudflareUrl(log) {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(log);
  return match ? match[0].toLowerCase() : null;
}

async function waitForTunnelUrl(timeoutMs = 45_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { stdout, stderr } = await run("docker", ["compose", "--profile", "quick", "logs", "--no-color", "cloudflared-quick"], {
      cwd: root,
    }).catch(() => ({ stdout: "", stderr: "" }));
    const url = extractTryCloudflareUrl(stdout + "\n" + stderr);
    if (url) return url;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("Could not read the quick tunnel URL from Docker logs. Run: docker compose --profile quick logs cloudflared-quick");
}

export async function setupQuickTunnel({
  site,
  envFile = join(root, ".env"),
  publicFile = join(root, "public", "tunnel.json"),
  start = true,
  timeoutMs = 45_000,
} = {}) {
  if (start) {
    await run("docker", ["compose", "--profile", "quick", "up", "-d", "--no-deps", "cloudflared-quick"], { cwd: root });
  }
  const host = await waitForTunnelUrl(timeoutMs);
  const current = readHostEnv(envFile);
  const staticSite = site ?? current.REGARDLESS_STATIC_SITE_URL?.trim() ?? "https://modularizer.github.io/regardless/";
  const tunnel = await setupTunnel({ host, envFile, publicFile });
  const link = createConnectionLink({ site: staticSite, host, kind: "weather", mode: "both" });
  await writeEnvFile(envFile, { REGARDLESS_STATIC_SITE_URL: staticSite, ...link.env });
  return { ...tunnel, link: link.link, site: staticSite };
}

async function main(argv) {
  const options = { open: false, start: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--open") options.open = true;
    else if (argv[i] === "--site") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --site.");
      options.site = value;
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log("Usage: npm run tunnel:quick -- [--site https://site.example/] [--open]");
      console.log(
        "Starts a temporary trycloudflare.com tunnel. The URL changes on restart; use tunnel:setup for a permanent named tunnel.",
      );
      return;
    } else throw new Error("Unknown option " + argv[i] + ".");
  }
  const result = await setupQuickTunnel(options);
  console.log("Temporary quick tunnel: " + result.origin);
  console.log("This URL changes when the quick tunnel restarts. Use tunnel:setup for a permanent tunnel.");
  console.log("Connection link (private token):\n" + result.link);
  console.log("Scan in Google Authenticator:\n" + renderTerminalQr(result.otpauth));
  console.log("Connection QR:\n" + renderTerminalQr(result.link));
  if (options.open) openSetupPage(result.otpauth, result.link);
  console.log("Restart the app, then commit and push public/tunnel.json if this is your public site.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
