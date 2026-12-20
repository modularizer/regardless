/** Optional foreground-launch provisioning for Ollama and the small Qwen planner. */
import { spawnSync } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { readOllamaCloudDisabled } from "./ollama-policy.mjs";
import { setTimeout as delay } from "node:timers/promises";

export const ownerPort = 11434,
  managedPort = 18434;
const lockPort = 18435;
const defaultModel = "qwen2.5:1.5b";
const modelPattern = /^(?:[A-Za-z0-9][A-Za-z0-9_-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
const safeModel = (value) =>
  typeof value === "string" &&
  value.length <= 100 &&
  modelPattern.test(value) &&
  !/(?:^|[:/._-])(?:cloud|remote)(?:$|[:/._-])/i.test(value);
const qwenFamily = (value) => typeof value === "string" && /^qwen[a-z0-9._-]*$/i.test(value);
const remote = (info) => info?.remote_model || info?.remote_host || info?.remoteModel || info?.remoteHost;
const installedQwen = (info) =>
  info &&
  !remote(info) &&
  qwenFamily(info.model_info?.["general.architecture"]) &&
  (info.capabilities === undefined || (Array.isArray(info.capabilities) && info.capabilities.includes("completion")));

/** Host loopback and host-only binds do not work against a remote Docker engine. */
export function usesLocalDocker(
  env = process.env,
  inspect = (context) =>
    spawnSync("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}", context], {
      env,
      encoding: "utf8",
      timeout: 1_200,
      stdio: ["ignore", "pipe", "ignore"],
    }),
) {
  const localEndpoint = (url) => typeof url === "string" && /^(?:unix:\/\/\/|npipe:\/\/)/.test(url.trim());
  // Treat an explicitly supplied network endpoint conservatively, even if a context also exists.
  if (env.DOCKER_HOST && !localEndpoint(env.DOCKER_HOST)) return false;
  const context = env.DOCKER_CONTEXT;
  if (!context || context === "default") return true;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(context)) return false;
  const report = inspect(context);
  return report?.status === 0 && localEndpoint(report.stdout);
}

function localJson(port, route, input, { signal, timeout = 1_500 } = {}) {
  if (![ownerPort, managedPort].includes(port)) throw new Error("Unexpected Ollama port.");
  const deadline = new AbortController();
  const abort = () => deadline.abort(signal?.reason);
  const timer = setTimeout(() => deadline.abort(new Error("Local Ollama request timed out.")), timeout);
  timer.unref();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  };
  const body = input === undefined ? undefined : JSON.stringify(input);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port,
        path: route,
        agent: false,
        signal: deadline.signal,
        method: body === undefined ? "GET" : "POST",
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }),
      },
      (response) => {
        if (response.statusCode === 404 && route === "/api/show") {
          response.destroy();
          resolve(null);
          return;
        }
        if (response.statusCode !== 200) {
          response.destroy();
          reject(Object.assign(new Error("Ollama " + route + " returned HTTP " + response.statusCode + "."), { status: response.statusCode }));
          return;
        }
        if (Number(response.headers["content-length"]) > 256_000) {
          response.destroy();
          reject(new Error("Ollama " + route + " response exceeded the size limit."));
          return;
        }
        const chunks = [];
        let size = 0;
        response.on("error", reject);
        response.on("aborted", () => reject(new Error("Local Ollama response interrupted.")));
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > 256_000) response.destroy(new Error("Ollama " + route + " response exceeded the size limit."));
          else chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("Ollama " + route + " did not return valid JSON."));
          }
        });
      },
    );
    req.on("error", reject);
    req.once("close", cleanup);
    req.end(body);
  });
}

export async function chooseOllamaPort(options = {}, read = localJson) {
  try {
    return (await readOllamaCloudDisabled((route) => read(ownerPort, route, undefined, { ...options, timeout: 900 })))
      ? ownerPort
      : managedPort;
  } catch {
    return managedPort;
  }
}
async function waitForPolicy(port, signal, read) {
  for (let attempts = 0; attempts < (port === managedPort ? 24 : 1); attempts++) {
    signal?.throwIfAborted();
    try {
      if (await readOllamaCloudDisabled((route) => read(port, route, undefined, { signal }))) return;
      throw new Error("Ollama must run with cloud features disabled.");
    } catch (error) {
      if (port !== managedPort || attempts === 23) throw error;
      await delay(500, undefined, { signal });
    }
  }
}

/** No prompts leave the app. The only bootstrap write is pulling one fixed, local model package. */
export async function prepareQwen({ port, startManaged, signal, report = () => {}, configured }, read = localJson) {
  if (port === managedPort) await startManaged(signal);
  await waitForPolicy(port, signal, read);
  const listed = await read(port, "/api/tags", undefined, { signal });
  if (!Array.isArray(listed?.models)) throw new Error("Ollama model inventory was unavailable.");
  const candidates = new Set([defaultModel]);
  if (safeModel(configured)) candidates.add(configured);
  for (const row of listed.models.slice(0, 160)) {
    const name = row?.model ?? row?.name;
    const rawName = safeModel(name) ? name.split("/").at(-1)?.split(":")[0] : undefined;
    if (safeModel(name) && !remote(row) && (qwenFamily(rawName) || qwenFamily(row.details?.family))) candidates.add(name);
    if (candidates.size >= 10) break;
  }
  const checked = await Promise.all(
    [...candidates].map((name) => read(port, "/api/show", { model: name }, { signal }).then((info) => [name, info])),
  );
  const found = checked.find(([, info]) => installedQwen(info));
  if (found) {
    report("Using installed local Qwen (" + found[0] + ").");
    return "reused";
  }
  if (checked[0]?.[1] !== null) throw new Error("The default Qwen name points to something other than a local chat model.");
  // Reconfirm cloud policy immediately before modifying any local model store.
  await waitForPolicy(port, signal, read);
  report("Downloading " + defaultModel + " (~986 MB) for local Ask. Weather is available during setup.");
  const pulled = await read(port, "/api/pull", { model: defaultModel, stream: false }, { signal, timeout: 30 * 60_000 });
  if (pulled?.status !== "success") throw new Error("Qwen model download did not finish.");
  await waitForPolicy(port, signal, read);
  if (!installedQwen(await read(port, "/api/show", { model: defaultModel }, { signal })))
    throw new Error("The downloaded Qwen model was not verified as a local chat model.");
  report("Local Qwen is ready in Ask.");
  return "installed";
}

/** Process-scoped, host-wide launch lock. Closing the process frees it even after a crash. No stale files. */
export async function withQwenLock(work) {
  const lock = createServer((socket) => {
    socket.destroy();
  });
  const acquired = await new Promise((resolve, reject) => {
    const failed = (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error));
    lock.once("error", failed);
    lock.listen(lockPort, "127.0.0.1", () => {
      lock.off("error", failed);
      resolve(true);
    });
  });
  if (!acquired) return undefined;
  try {
    return await work();
  } finally {
    lock.close();
  }
}
