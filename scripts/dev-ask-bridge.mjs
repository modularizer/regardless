/** Hot-reload only the host Ask process. Compose keeps the same private endpoint and token. */
import { fork } from "node:child_process";
import { watch } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const checkout = fileURLToPath(new URL("..", import.meta.url));
const publicInputs = new Set(["home-ask-model-input.js", "home-ask-intent.js", "weather-path.js", "weather-search.js"]);
const scriptInput = (name) => /\.(?:mjs|py|ts)$/.test(name) && !/\.test\./.test(name);
const validAddress = (value) => typeof value === "string" && /^\d{1,5}:[a-f0-9]{64}$/.test(value);

function launchWorker(root, executable, options, address) {
  const proc = fork(join(root, "scripts", "dev-ask-bridge-worker.mjs"), [], {
    cwd: root,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    execArgv: [],
  });
  const exit = new Promise((resolve) => {
    proc.once("exit", resolve);
    proc.once("error", resolve);
  });
  const ready = new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(null), 4_000);
    const finish = (value) => {
      clearTimeout(timeout);
      resolve(validAddress(value) ? value : null);
    };
    proc.once("message", (message) => finish(message?.address));
    void exit.then(() => finish(null));
  });
  proc.send({ executable, options, address }, () => {
    /* Worker exit resolves readiness if IPC closed. */
  });
  let closing;
  function close() {
    closing ??= (async () => {
      const kill = setTimeout(() => proc.kill("SIGKILL"), 2_000);
      proc.kill("SIGTERM");
      await exit;
      clearTimeout(kill);
    })();
    return closing;
  }
  return { ready, close };
}

export async function watchHostAskBridge(executable, options, { root = checkout, log = console.log } = {}) {
  if (options.editCheckout !== true && !executable && !options.codexExecutable) return null;
  let worker = launchWorker(root, executable, options);
  const setting = await worker.ready;
  if (!setting) {
    await worker.close();
    return null;
  }
  let closed = false,
    timer,
    queue = Promise.resolve();
  const watchers = [];
  function schedule() {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      queue = queue
        .then(async () => {
          if (closed) return;
          await worker.close();
          if (closed) return;
          worker = launchWorker(root, executable, options, setting);
          const ready = await worker.ready;
          if (closed) return;
          if (ready === setting) log("Reloaded host Ask bridge.");
          else {
            await worker.close();
            log("Host Ask bridge did not reload. Fix the error and save again.");
          }
        })
        .catch(() => {
          if (!closed) log("Host Ask bridge reload failed. Save again to retry.");
        });
    }, 150);
  }
  for (const [directory, relevant] of [
    ["scripts", scriptInput],
    ["public", (name) => publicInputs.has(name)],
  ]) {
    try {
      const watcher = watch(join(root, directory), (type, name) => {
        if (!name || relevant(String(name))) schedule();
      });
      watcher.on("error", () => {
        if (!closed) log("Could not watch " + directory + " for host Ask changes.");
      });
      watchers.push(watcher);
    } catch {
      log("Could not watch " + directory + " for host Ask changes.");
    }
  }
  return {
    setting,
    async close() {
      closed = true;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
      await queue;
      await worker.close();
    },
  };
}
