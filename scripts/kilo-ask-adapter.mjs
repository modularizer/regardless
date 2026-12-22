/** No-auth, no-tools Kilo Gateway via the host's installed Kilo CLI. */
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

const model = "kilo/kilo-auto/free";
const modelChoice = { model, label: "Auto Free (router)", provider: "Kilo Gateway" };
const catalogURL = "https://ai-gateway.kilo.ai/api/v1/models";
const providers = {
  google: "Google", nvidia: "NVIDIA", deepseek: "DeepSeek", minimax: "MiniMax", "z-ai": "Z.ai",
  openai: "OpenAI", anthropic: "Anthropic", qwen: "Alibaba", mistralai: "Mistral AI",
  moonshotai: "Moonshot AI", xiaomi: "Xiaomi", upstage: "Upstage", "meta-llama": "Meta",
};
export async function readKiloFreeModels(fetcher = fetch) {
  const response = await fetcher(catalogURL, { redirect: "error", signal: AbortSignal.timeout(5_000) });
  if (!response.ok || !response.body) return [];
  let size = 0;
  const data = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2_000_000) return [];
    data.push(chunk);
  }
  const catalog = JSON.parse(Buffer.concat(data).toString("utf8"));
  if (!Array.isArray(catalog.data)) return [];
  const models = new Map();
  for (const row of catalog.data.slice(0, 2_000)) {
    const id = row?.id;
    if (typeof id !== "string" || !/^[a-z0-9_-]+\/[a-z0-9_.-]+(?::free)?$/i.test(id) ||
      id.length > 110 || id.startsWith("kilo-auto/") || row.isFree !== true ||
      ![row.pricing?.prompt, row.pricing?.completion, row.pricing?.request].every(price => price === "0" || price === 0))
      continue;
    const author = id.split("/")[0];
    models.set(id, { model: "kilo/" + id, label: id, provider: providers[author] ?? author });
  }
  return [...models.values()].slice(0, 18);
}

const agent = "weather-ask";
const options = {
  permission: { "*": "deny" },
  enabled_providers: ["kilo"],
  model,
  small_model: model,
  share: "disabled",
  plugin: [],
  mcp: {},
  agent: { [agent]: { mode: "primary", permission: { "*": "deny" }, steps: 1 } },
};

export function kiloAskEnv(cwd, env = {}) {
  const locale = Object.fromEntries(["PATH", "LANG", "LC_ALL"].flatMap(key => typeof env[key] === "string" ? [[key, env[key]]] : []));
  const proxy = {};
  for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) {
    const raw = env[key] ?? process.env[key];
    try {
      const url = new URL(raw);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/")
        proxy[key] = url.origin;
    } catch { /* No credentialed proxy settings go into the child. */ }
  }
  const certs = Object.fromEntries(["NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR"].flatMap(key => {
    const value = env[key] ?? process.env[key];
    return typeof value === "string" && value.length <= 4096 ? [[key, value]] : [];
  }));
  return {
    ...locale, ...proxy, ...certs,
    HOME: cwd, XDG_CONFIG_HOME: join(cwd, "config"), XDG_DATA_HOME: join(cwd, "data"),
    XDG_CACHE_HOME: join(cwd, "cache"), XDG_STATE_HOME: join(cwd, "state"),
    KILO_CONFIG_CONTENT: JSON.stringify(options),
    KILO_PURE: "1", KILO_DISABLE_AUTOUPDATE: "1", KILO_DISABLE_DEFAULT_PLUGINS: "1",
    KILO_DISABLE_PROJECT_CONFIG: "1", KILO_DISABLE_CLAUDE_CODE: "1", KILO_DISABLE_EXTERNAL_SKILLS: "1",
    KILO_TELEMETRY_LEVEL: "off", KILO_DISABLE_LSP_DOWNLOAD: "1", KILO_DISABLE_AUTOCOMPACT: "1",
    KILO_SESSION_RETRY_LIMIT: "1", NO_COLOR: "1", CI: "1",
  };
}

function verifiedAgent(data, cwd) {
  if (data?.name !== agent || data.mode !== "primary" || data.steps !== 1 || !Array.isArray(data.permission)) return false;
  const reset = data.permission.findLastIndex(rule => rule.permission === "*" && rule.pattern === "*");
  if (reset < 0 || data.permission[reset].action !== "deny") return false;
  // Current Kilo adds private tool-output directory access after agent rules. No other allow can follow the deny.
  if (data.permission.slice(reset + 1).some(rule =>
    rule.action !== "deny" && !(rule.permission === "external_directory" && rule.action === "allow" &&
      rule.pattern === join(cwd, "data", "kilo", "tool-output", "*")))) return false;
  return !!data.tools && data.tools.bash === false && data.tools.read === false && data.tools.write === false &&
    Object.values(data.tools).every(value => value === false);
}

export function parseKiloWeatherResult(stdout, selected = model) {
  const allowed = new Set(["step_start", "step_finish", "text", "reasoning"]);
  let answer = "", complete = false;
  for (const line of stdout.trim().split(/\r?\n/)) {
    const event = JSON.parse(line);
    if (!allowed.has(event?.type)) throw new Error("Kilo returned a tool event, error, or unsupported response.");
    if (event.type === "step_finish") {
      const used = event.part?.model;
      if (complete || event.part?.reason !== "stop" || event.part?.cost !== 0 || used?.providerID !== "kilo" ||
        (selected !== model && selected !== "kilo/" + used.modelID))
        throw new Error("Kilo did not complete with the selected free model.");
      complete = true;
    }
    if (event.type === "text") {
      if (typeof event.part?.text !== "string") throw new Error("Kilo returned invalid text.");
      answer += event.part.text;
      if (answer.length > 4_096) throw new Error("Kilo returned too much text.");
    }
  }
  if (!complete) throw new Error("Kilo returned an incomplete response.");
  const fenced = answer.trim().match(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i);
  return JSON.parse(fenced?.[1] ?? answer);
}

async function hostUnmanaged() {
  const locations = process.platform === "linux" ? ["/etc/kilo"] : process.platform === "darwin"
    ? ["/Library/Application Support/kilo", "/etc/kilo"] : null;
  if (!locations) return false;
  for (const path of locations) {
    try { await lstat(path); return false; }
    catch (error) { if (error.code !== "ENOENT") return false; }
  }
  return true;
}

export async function createKiloAskAdapter({ executable, cwd, env, run, signal, unmanaged = hostUnmanaged, fetcher = fetch }) {
  if (typeof executable !== "string" || !isAbsolute(executable) || !await unmanaged()) return null;
  let probe;
  async function sandbox(work) {
    const directory = await mkdtemp(join(cwd, "kilo-ask-"));
    try {
      return await work((args, extra) => run(executable, args, { cwd: directory, env: kiloAskEnv(directory, env), signal, ...extra }), directory);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
  function status() {
    if (!probe || Date.now() - probe.at > 60_000) {
      probe = { at: Date.now(), result: sandbox(async (call, directory) => {
        const [version, raw, discovered] = await Promise.all([
          call(["--version"], { timeout: 4_000 }),
          call(["debug", "agent", agent, "--pure"], { timeout: 5_000 }),
          readKiloFreeModels(fetcher).catch(() => []),
        ]);
        const parts = /^(\d+)\.(\d+)\.\d+$/.exec(version.trim());
        if (!parts || Number(parts[1]) !== 7 || Number(parts[2]) < 10) throw new Error();
        const data = JSON.parse(raw);
        if (!verifiedAgent(data, directory)) throw new Error();
        return { models: [...discovered, modelChoice] };
      }).catch(() => ({ models: [], reason: "Update Kilo Code to a CLI version with verified noninteractive, no-tools mode." })) };
    }
    return probe.result;
  }
  return {
    status,
    async run(selected, config) {
      if (!["weather_card_intent","weather_workflow_decision"].includes(config.name) || !(await status()).models.some(choice => choice.model === selected) || !await unmanaged())
        throw new Error("Kilo weather mode is unavailable.");
      return sandbox(async (call, directory) => {
        const data = JSON.parse(await call(["debug", "agent", agent, "--pure"], { timeout: 5_000 }));
        if (!verifiedAgent(data, directory)) throw new Error("Kilo tools are not disabled.");
        const input = config.instructions + "\nJSON schema: " + JSON.stringify(config.schema) + "\nInput JSON: " + JSON.stringify(config.input);
        return parseKiloWeatherResult(await call(
          ["run", "--pure", "--agent", agent, "--model", selected, "--format", "json", "--title", "Regardless weather view"],
          { input, timeout: 18_000 },
        ), selected);
      });
    },
  };
}
