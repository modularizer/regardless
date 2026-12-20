// Bootstrap with Node and npm, then start the shared Docker Compose stack.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch } from "./start.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const npm = process.platform === "win32" ? process.env.npm_execpath : undefined;
const help =
  "Usage: npm run setup\nInstalls locked host tooling, then launches the Docker app and prepares Qwen just like npm run start.";

function run(command, args, env = process.env, label = args.join(" ")) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env });
  if (result.error?.code === "ENOENT") throw new Error(`Install ${command} and make it available on PATH.`);
  if (result.error || result.status || result.signal) {
    // Ctrl+C is normal for a foreground web server.
    if (result.signal === "SIGINT" || result.status === 130) process.exit(130);
    throw new Error(`${label} failed${result.status ? ` (exit ${result.status})` : ""}.`);
  }
}
function runNpm(args, env) {
  if (process.platform === "win32") {
    if (!npm) throw new Error("Run this with npm: npm run setup.");
    run(process.execPath, [npm, ...args], env, `npm ${args.join(" ")}`);
  } else run("npm", args, env, `npm ${args.join(" ")}`);
}
async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(help);
    return;
  }
  if (args.length && !(args.length === 1 && args[0] === "--qwen")) throw new Error(help);
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 9)) throw new Error("Install Node.js 22.9 or newer, then rerun npm run setup.");
  runNpm(["ci", "--include=dev"]);
  runNpm(["run", "build"]);
  process.exitCode = await launch("start");
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`Setup: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
