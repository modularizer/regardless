/** Use the real interactive Freepi process, but never give it the host home or repository. */
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";

const driver = fileURLToPath(new URL("./ask-pty.py", import.meta.url));
const guard = fileURLToPath(new URL("./freepi-ask-guard.ts", import.meta.url));
const exactFreeModel = /^deepseek\/deepseek-v4(?:\.1)?-flash$/;
const tested = /^(?:free-pi-cli\s+)?v?0\.6\.40$/m;

async function copyPrivateLogin(path, target) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const entry = await file.stat();
    if (!entry.isFile() || entry.size < 1 || entry.size > 32_768 ||
      entry.uid !== process.getuid() || (entry.mode & 0o077) !== 0) throw new Error("Not a private Freepi login file.");
    await pipeline(file.createReadStream({ start: 0, end: entry.size - 1, autoClose: false }),
      createWriteStream(target, { flags: "wx", mode: 0o600 }));
  } finally {
    await file.close();
  }
}

export async function createFreepiAskAdapter({ executable, cwd, env, run }) {
  if (process.platform === "win32" || typeof executable !== "string" || !isAbsolute(executable)) return null;
  const login = join(env.HOME, ".free-pi", "agent", "credentials.json");
  const safeEnv = Object.fromEntries(["PATH", "LANG", "LC_ALL"].flatMap(key =>
    typeof env[key] === "string" ? [[key, env[key]]] : [],
  ));
  async function session(model, config) {
    const base = await mkdtemp(join(cwd, "freepi-ask-"));
    try {
      const home = join(base, "home"), work = join(base, "work"), events = join(base, "events");
      const agent = join(home, ".free-pi", "agent");
      const extensions = join(agent, "extensions");
      await Promise.all([mkdir(work), mkdir(events, { mode: 0o700 }), mkdir(extensions, { recursive: true, mode: 0o700 })]);
      await copyPrivateLogin(login, join(agent, "credentials.json"));
      await Promise.all([
        copyFile(guard, join(extensions, "regardless-weather-only.ts"), constants.COPYFILE_EXCL),
        writeFile(join(home, ".free-pi", "config.json"), JSON.stringify({ secretShield: true, autoUpdate: false, herdr: false })),
      ]);
      const childEnv = {
        ...safeEnv, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"),
        XDG_CACHE_HOME: join(home, ".cache"), XDG_STATE_HOME: join(home, ".local", "state"),
        FREEPI_NO_AUTO_UPDATE: "1", FREEPI_NO_INTRO: "1", FREEPI_HERDR: "0",
        ...(model ? { REGARDLESS_FREEPI_MODEL: model } : {}),
      };
      const spec = {
        cwd: work, events, nonce: randomBytes(16).toString("hex"),
        argv: [executable, "--new", ...(model ? ["--model", model] : [])],
        ...(config ? { prompt: "Choose a read-only weather view. " + config.instructions
          + " Schema: " + JSON.stringify(config.schema) + " Input: " + JSON.stringify(config.input) } : {}),
      };
      const result = JSON.parse(await run("python3", [driver], {
        cwd: work, env: childEnv, input: JSON.stringify(spec), timeout: config ? 30_000 : 14_000,
        gracefulKill: true,
      }));
      return result;
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  }
  let probe;
  return {
    async status() {
      if (!probe || Date.now() - probe.time > 60_000) probe = { time: Date.now(), result: (async () => {
        try {
          const version = await run(executable, ["--version"], { env: { ...safeEnv, HOME: cwd }, cwd, includeStderr: true });
          if (!tested.test(version.trim())) return { models: [], reason: "Freepi Ask has been verified with CLI 0.6.40 only." };
          const result = await session();
          if (result.status !== "ready") return { models: [], reason: "Freepi needs a current login and consent in its own terminal, or its free model wasn't available." };
          const models = (Array.isArray(result.models) ? result.models : []).filter(row => row?.provider === "DeepSeek" &&
            exactFreeModel.test(row.model) && typeof row.label === "string");
          return { models };
        } catch (error) {
          return { models: [], reason: error?.code === "ENOENT"
            ? "Freepi Ask needs your existing Freepi login and Python 3 on the host."
            : "Freepi couldn't start in a private, tool-disabled terminal." };
        }
      })() };
      return probe.result;
    },
    async run(model, config) {
      if (!["weather_card_intent","weather_workflow_decision"].includes(config.name) || !exactFreeModel.test(model) ||
        !(await this.status()).models.some(row => row.model === model)) throw new Error("Freepi model is not ready.");
      const result = await session(model, config);
      if (result.status !== "done") throw new Error("Freepi could not complete the weather request.");
      return result.result;
    },
  };
}
