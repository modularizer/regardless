/** Guided one-command host setup: Docker app, Cloudflare tunnel, OTP, and connection QR codes. */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createConnectionLink, writeEnvFile } from "./connect-link.mjs";
import { readHostEnv } from "./host-env.mjs";
import { openSetupPage, renderTerminalQr } from "./qr-render.mjs";
import { setupQuickTunnel } from "./tunnel-quick.mjs";
import { setupTunnel } from "./tunnel-setup.mjs";

const runExec = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));
const defaultSite = "https://modularizer.github.io/regardless/";

export function tunnelHostOrigin(raw) {
  let text = String(raw ?? "")
    .trim()
    .replace(/\/$/, "");
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  try {
    const url = new URL(text);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!(url.protocol === "https:" || (url.protocol === "http:" && local))) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function parseHostSetupArgs(argv) {
  const options = { open: false, start: true, dev: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--quick") options.mode = "quick";
    else if (arg === "--open") options.open = true;
    else if (arg === "--no-start") options.start = false;
    else if (arg === "--dev") options.dev = true;
    else if (arg === "--host" || arg === "--token-file" || arg === "--site") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for " + arg + ".");
      if (arg === "--host") options.host = value;
      else if (arg === "--token-file") options.tokenFile = value;
      else options.site = value;
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error("Unknown option " + arg + ".");
  }
  if (options.host && options.mode === "quick") throw new Error("Use --host only with a named tunnel, not --quick.");
  return options;
}

async function runDocker(args, envFile, dev = false) {
  const fileArgs = ["compose", "-f", "compose.yaml", ...(dev ? ["-f", "compose.dev.yaml"] : []), ...args];
  const env = { ...process.env };
  const saved = readHostEnv(envFile);
  const savedPort = saved.PORT?.trim();
  if (!/^[1-9][0-9]{0,4}$/.test(env.PORT ?? "") || env.PORT === "0") env.PORT = savedPort || "3000";
  try {
    return await runExec("docker", fileArgs, { cwd: root, env, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    const detail = typeof error.stderr === "string" && error.stderr.trim() ? error.stderr.trim().split("\n").slice(-6).join("\n") : "";
    throw new Error("Docker command failed. Make sure Docker is running and try again." + (detail ? "\n" + detail : ""), {
      cause: error,
    });
  }
}

async function askLine(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function askSecret(question) {
  if (!process.stdin.isTTY) throw new Error("No token found. Set REGARDLESS_TUNNEL_TOKEN in .env or pass --token-file.");
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolveValue, reject) => {
    let value = "";
    const finish = (error) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off("keypress", onKey);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolveValue(value.trim());
    };
    const onKey = (text, key) => {
      if (key?.ctrl && key.name === "c") finish(new Error("Setup cancelled."));
      else if (key?.name === "return" || key?.name === "enter") finish();
      else if (key?.name === "backspace") {
        value = value.slice(0, -1);
        process.stdout.write("\b \b");
      } else if (text) {
        value += text;
        process.stdout.write("*");
      }
    };
    process.stdin.on("keypress", onKey);
  });
}

function setupQr(otpauth, link, open) {
  return openSetupPage(otpauth, link, { open });
}

async function namedTunnel(options, envFile, publicFile) {
  const saved = readHostEnv(envFile);
  let hostInput = options.host ?? saved.REGARDLESS_TUNNEL_HOSTNAME;
  let token = process.env.REGARDLESS_TUNNEL_TOKEN?.trim() || saved.REGARDLESS_TUNNEL_TOKEN?.trim() || "";
  if (options.tokenFile) token = (await readFile(resolve(options.tokenFile), "utf8")).trim();
  const interactive = options.interactive && process.stdin.isTTY && process.stdout.isTTY;
  if (!hostInput && interactive) hostInput = await askLine("Public tunnel hostname (for example weather.example.com): ");
  const host = tunnelHostOrigin(hostInput);
  if (!host) throw new Error("Set the public tunnel URL with --host https://weather.example.com.");
  if (!token && interactive) token = await askSecret("Cloudflare tunnel token (paste it; input is hidden): ");
  if (!token) throw new Error("No tunnel token found. Add REGARDLESS_TUNNEL_TOKEN to .env, pass --token-file, or use --quick.");
  const site = options.site ?? saved.REGARDLESS_STATIC_SITE_URL?.trim() ?? defaultSite;
  const tunnel = await setupTunnel({ host, token, envFile, publicFile });
  const link = createConnectionLink({ site, host, kind: "weather", mode: "both" });
  await writeEnvFile(envFile, { REGARDLESS_STATIC_SITE_URL: site, ...link.env });
  if (options.start) {
    await runDocker(["up", "-d", "--build", "app", "db"], envFile, options.dev);
    await runDocker(["--profile", "tunnel", "up", "-d", "cloudflared"], envFile, options.dev);
  }
  return { ...tunnel, link: link.link, site, mode: "named" };
}

async function quickTunnel(options, envFile, publicFile) {
  if (options.start) await runDocker(["up", "-d", "--build", "app", "db"], envFile, options.dev);
  const saved = readHostEnv(envFile);
  const site = options.site ?? saved.REGARDLESS_STATIC_SITE_URL?.trim() ?? defaultSite;
  const tunnel = await setupQuickTunnel({ site, envFile, publicFile, start: options.start });
  if (options.start) await runDocker(["up", "-d", "--no-build", "app"], envFile, options.dev);
  return { ...tunnel, mode: "quick" };
}

export async function runHostSetup(options, { envFile = join(root, ".env"), publicFile = join(root, "public", "tunnel.json") } = {}) {
  const resolved = { ...options, interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY) };
  if (!resolved.mode) {
    if (resolved.host) resolved.mode = "named";
    else if (process.stdin.isTTY && process.stdout.isTTY) {
      const answer = await askLine("Tunnel type: 1) permanent named Cloudflare tunnel [default] 2) temporary quick tunnel: ");
      resolved.mode = answer === "2" ? "quick" : "named";
      resolved.interactive = true;
      if (resolved.mode === "quick") resolved.interactive = false;
    } else throw new Error("Pass --host and --token-file for a named tunnel, or --quick for a temporary tunnel.");
  }
  const result =
    resolved.mode === "quick" ? await quickTunnel(resolved, envFile, publicFile) : await namedTunnel(resolved, envFile, publicFile);
  if (resolved.open) setupQr(result.otpauth, result.link, true);
  return result;
}

async function main(argv) {
  const options = parseHostSetupArgs(argv);
  if (options.help) {
    console.log(
      "Usage: npm run host:setup -- [--quick | --host https://weather.example.com --token-file PATH] [--site URL] [--open] [--dev]",
    );
    console.log("With no tunnel flags, prompts for the tunnel type on a terminal.");
    console.log("Named tunnel token can also be REGARDLESS_TUNNEL_TOKEN in .env.");
    return;
  }
  const result = await runHostSetup(options);
  console.log("Tunnel mode: " + (result.mode === "named" ? "permanent named Cloudflare tunnel" : "temporary Cloudflare quick tunnel"));
  console.log("Server address: " + result.origin);
  if (result.mode === "quick") console.log("Quick tunnel addresses change on restart. Use named tunnel setup for permanent hosting.");
  console.log("Connection link (contains a private token):\n" + result.link);
  console.log("Scan in Google Authenticator:\n" + renderTerminalQr(result.otpauth));
  console.log("Scan in Regardless:\n" + renderTerminalQr(result.link));
  console.log("Connection QR page saved to " + openSetupPage(result.otpauth, result.link, { open: false }).file);
  console.log(
    "Open http://127.0.0.1:" + (readHostEnv(join(root, ".env")).PORT?.trim() || "3000") + "/ai-tools to create more access links.",
  );
  console.log("Commit and push public/tunnel.json when this is your public static site.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
