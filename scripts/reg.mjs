#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readHostEnv } from "./host-env.mjs";
import { existsSync } from "node:fs";
import { request } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const help = `Regardless
  reg start                  Start the Docker app in the foreground
  reg setup                   Install dependencies, build, and start
  reg stop                   Stop the Docker app and database; keep the volume
  reg status                 Check whether the local app responds
  reg admin password|token    Set an admin password or issue a login token
  reg agent-gateway           Start the agent gateway in the foreground`;

function tool(args, binary = process.execPath) {
  const result = spawnSync(binary, args, { cwd: root, stdio: "inherit" });
  if (result.error)
    throw new Error(
      binary === "npm"
        ? "Install npm and make it available on PATH."
        : binary === "docker"
          ? "Install Docker with the Compose plugin and make it available on PATH."
          : "The Regardless command could not start.",
    );
  if (result.signal === "SIGINT") process.exitCode = 130;
  else if (result.signal === "SIGTERM") process.exitCode = 143;
  else process.exitCode = result.status ?? 1;
}
function requireBuilt(relativePath) {
  if (!existsSync(resolve(root, relativePath))) throw new Error("Regardless is not built. Run reg setup.");
}
function ensureNode() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 9)) throw new Error("Install Node.js 22.9 or newer.");
}
function healthy(port) {
  return new Promise((resolveStatus) => {
    const req = request(
      { hostname: "127.0.0.1", port, path: "/", agent: false, signal: AbortSignal.timeout(1800) },
      (response) => {
        if (response.statusCode !== 200 || !response.headers["content-type"]?.includes("text/html")) {
          response.destroy();
          resolveStatus(false);
          return;
        }
        let html = "";
        response.setEncoding("utf8");
        response.on("error", () => resolveStatus(false));
        response.on("data", (chunk) => {
          html += chunk;
          // Identify the local service via the document title; don't download the entire page.
          if (/<title>[^<]*Regardless\b/i.test(html)) {
            resolveStatus(true);
            response.destroy();
          } else if (html.length > 65_536) response.destroy();
        });
        response.on("end", () => resolveStatus(false));
        response.on("close", () => resolveStatus(false));
      },
    );
    req.on("error", () => resolveStatus(false));
    req.end();
  });
}
async function status() {
  const envFile = resolve(root, ".env");
  const port = Number(process.env.PORT ?? readHostEnv(envFile).PORT ?? 3000);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error("Set PORT to an integer from 1 to 65535.");
  const url = `http://127.0.0.1:${port}/`;
  if (!(await healthy(port))) {
    console.log(`Regardless did not respond at ${url}. Run reg start to open it locally.`);
    process.exitCode = 1;
  } else console.log(`Regardless is running at ${url}.`);
}
async function main([command, ...args]) {
  if (!command || command === "--help" || command === "-h") {
    console.log(help);
    return;
  }
  if (!["start", "stop", "status"].includes(command)) ensureNode();
  if (command === "start" && !args.length) {
    tool(["scripts/start.mjs", "start"]);
  } else if (command === "setup" && (!args.length || (args.length === 1 && args[0] === "--qwen"))) {
    tool(["scripts/setup.mjs", ...args]);
  } else if (command === "stop" && !args.length) tool(["scripts/start.mjs", "stop"]);
  else if (command === "status" && !args.length) await status();
  else if (command === "admin" && args.length === 1 && ["password", "token"].includes(args[0])) {
    if (!existsSync(resolve(root, "node_modules", "tsx"))) throw new Error("Run reg setup before configuring admin access.");
    tool(["run", "admin:" + args[0]], "npm");
  } else if (command === "agent-gateway" && !args.length) {
    const script = "dist/answer-tools/agent-gateway.js";
    requireBuilt(script);
    tool(["--env-file-if-exists=.env", script]);
  } else throw new Error(help);
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`reg: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
