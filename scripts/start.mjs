/** Shared dependency-free entry point for the production and development Compose launches. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readHostEnv } from "./host-env.mjs";
import { ensurePushKeys } from "./push-keys.mjs";
import { ensureRemoteAccessSecret } from "./remote-access-secret.mjs";
import { installReg } from "./install-reg.mjs";
import { maybeConfigureGroqAtStartup } from "./configure-groq.mjs";
import { discoverHostToolPaths } from "./host-tool-inventory.mjs";
import { watchHostAskBridge } from "./dev-ask-bridge.mjs";
import { startClaudeAskBridge } from "./claude-ask-bridge.mjs";
import { chooseOllamaPort, managedPort, prepareQwen, usesLocalDocker, withQwenLock } from "./qwen-bootstrap.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export function composeFiles(mode) {
  return [
    "compose",
    "--project-name",
    "regardless",
    "--file",
    "compose.yaml",
    ...(mode === "dev" ? ["--file", "compose.dev.yaml"] : []),
  ];
}
const managedFiles = ["compose", "--project-name", "regardless-qwen", "--file", "compose.ollama.yaml"];
const child = (args, options = {}) => spawn("docker", args, { cwd: root, stdio: "inherit", ...options });
const wait = (process) =>
  new Promise((resolve, reject) => {
    process.once("error", reject);
    process.once("exit", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1)));
  });

function localSetup() {
  try { ensureRemoteAccessSecret(root); }
  catch { console.warn("Remote access setup was skipped; check the private .env file."); }
  try {
    ensurePushKeys(root);
  } catch (error) {
    if (error?.code !== "EEXIST") console.warn("Push setup was skipped; existing settings were not changed.");
  }
  try {
    const reg = installReg();
    if (reg.status === "conflict") console.warn("Kept the existing reg command; use npm run start.");
  } catch {
    console.warn("Could not install the optional reg launcher; use npm run start.");
  }
}

export async function launch(mode) {
  if (!["dev", "start", "stop"].includes(mode)) throw new Error("Use npm run dev, npm run start or npm run stop.");
  if (mode === "stop") {
    const primary = await wait(child([...composeFiles("start"), "stop", "app", "db"]));
    // Only stop the private sidecar, never the operator's independently managed Ollama.
    if (usesLocalDocker()) await wait(child([...managedFiles, "stop", "ollama"])).catch(() => {});
    return primary;
  }
  localSetup();
  let file = {};
  try { await maybeConfigureGroqAtStartup({ cwd: root }); }
  catch (error) {
    if (error?.code === "GROQ_SETUP_CANCELLED") return 130;
    console.warn("Groq setup was skipped. Starting Regardless without a new key.");
  }
  try { file = readHostEnv(resolve(root, ".env")); }
  catch { console.warn("Unable to load optional host settings from .env. Check its syntax."); }
  const setting = (key) => process.env[key] ?? file[key];
  const localDocker = usesLocalDocker();
  if (!localDocker) console.log("Remote Docker is selected; skipping host-local Qwen setup and tool inventory.");
  const installedTools = localDocker ? discoverHostToolPaths() : new Map();
  const hostTools = [...installedTools.keys()];
  if (localDocker) {
    const toolNames = {
      "host-claude-code": "Claude Code", "host-codex-cli": "Codex CLI",
      "host-freebuff": "Freebuff", "host-kilo": "Kilo Code", "host-freepi": "Freepi",
    };
    console.log(hostTools.length
      ? "AI CLIs found on this host: " + hostTools.map(id => toolNames[id]).join(", ") + "."
      : "No supported AI CLIs found on PATH or in common user bin directories.");
  }
  const controller = new AbortController();
  const { signal } = controller;
  const skipQwen = !localDocker || setting("REGARDLESS_AUTO_QWEN") === "0";
  const port = skipQwen ? undefined : await chooseOllamaPort({ signal });
  const claude = await (mode === "dev" ? watchHostAskBridge : startClaudeAskBridge)(
    setting("REGARDLESS_AUTO_CLAUDE") === "0" ? null : installedTools.get("host-claude-code"),
    {
      appPort: Number(setting("PORT")??3000),
      editCheckout: mode === "dev" && localDocker,
      codexExecutable: setting("REGARDLESS_AUTO_CODEX") === "0" ? null : installedTools.get("host-codex-cli"),
      kiloExecutable: setting("REGARDLESS_AUTO_KILO") === "0" ? null : installedTools.get("host-kilo"),
      freepiExecutable: setting("REGARDLESS_AUTO_FREEPI") === "0" ? null : installedTools.get("host-freepi"),
    },
  ).catch(() => {
    console.warn("Could not start the private connection for host AI tools.");
    return null;
  });
  const app = child([...composeFiles(mode), "up", "--build", "app"], {
    env: {
      ...process.env,
      REGARDLESS_CLAUDE_ASK_BRIDGE: claude?.setting ?? "-",
      REGARDLESS_DETECTED_HOST_AI: hostTools.length ? hostTools.join(",") : "-",
      REGARDLESS_MANAGED_OLLAMA: port === managedPort ? "1" : "0",
      ...(process.env.GROQ_API_KEY && !setting("REGARDLESS_GROQ_API_KEY") ? { REGARDLESS_GROQ_API_KEY: process.env.GROQ_API_KEY } : {}),
    },
  });
  const result = wait(app);
  const interrupted = (name) => {
    controller.abort();
    app.kill(name);
  };
  const onInt = () => interrupted("SIGINT"),
    onTerm = () => interrupted("SIGTERM");
  process.once("SIGINT", onInt);
  process.once("SIGTERM", onTerm);
  const qwen =
    port === undefined
      ? undefined
      : withQwenLock(() =>
          prepareQwen({
            port,
            signal,
            configured: setting("REGARDLESS_HOST_OLLAMA_MODEL"),
            report: console.log,
            startManaged: async (cancel) => {
              console.log("Preparing the private Ollama service (first use can download several GB).");
              const code = await wait(child([...managedFiles, "up", "-d", "--wait", "--wait-timeout", "30", "ollama"], { signal: cancel }));
              if (code !== 0) throw new Error("Could not start the private Ollama container.");
            },
          }),
        ).catch((error) => {
          if (!signal.aborted)
            console.warn(
              "Local Qwen was not prepared. Weather will still work. " +
                (error instanceof Error ? error.message : "Check Ollama."),
            );
        });
  try {
    return await result;
  } finally {
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
    controller.abort();
    await Promise.all([qwen, claude?.close()]);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await launch(process.argv[2]);
  } catch (error) {
    console.error(
      "Start: " +
        (error?.code === "ENOENT"
          ? "Install Docker with the Compose plugin."
          : error instanceof Error
            ? error.message
            : String(error)),
    );
    process.exitCode = 1;
  }
}
