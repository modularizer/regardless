/** Codex is used only as a structured weather interpreter. App config and the host checkout are not loaded. */
import { lstat, mkdir, stat, symlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export const codexAskPolicy = [
  "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--ephemeral", "--color", "never",
  "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "hooks", "--disable", "apps",
  "--disable", "plugins", "--disable", "multi_agent", "--disable", "multi_agent_v2",
  "-c", 'web_search="disabled"',
  "-c", 'approval_policy="never"',
  "-c", 'shell_environment_policy.inherit="none"',
  "-c", 'default_permissions="regardless_ask"',
  "-c", 'permissions.regardless_ask.filesystem={":minimal"="read"}',
  "-c", 'permissions.regardless_ask.network.enabled=false',
];
const modelId = /^gpt-[0-9][a-z0-9.-]{0,79}$/;
const parseCatalog = raw => {
  const data = JSON.parse(raw);
  return (Array.isArray(data.models) ? data.models : []).filter(row => row?.visibility === "list" &&
    modelId.test(row.slug) && typeof row.display_name === "string").slice(0, 12)
    .map(row => ({ model: row.slug, label: row.display_name.slice(0, 80), provider: "OpenAI" }));
};
export async function createCodexAskAdapter({ executable, cwd, env, run, source = process.env, policyDir = "/etc/codex" }) {
  const hostHome = source.CODEX_HOME && isAbsolute(source.CODEX_HOME) ? source.CODEX_HOME : join(env.HOME, ".codex");
  const auth = join(hostHome, "auth.json");
  const codexHome = join(cwd, "codex-home");
  let initialized = false;
  function call(args, options) {
    return run(executable, args, {
      env: { PATH: env.PATH, LANG: env.LANG ?? "C.UTF-8", HOME: cwd, CODEX_HOME: codexHome, CI: "1" },
      cwd, ...options,
    });
  }
  async function verifyHost() {
    // Managed configuration may override local restrictions. No rule is changed or bypassed.
    const managedPaths = process.platform === "darwin" ? [policyDir, "/Library/Application Support/com.openai.codex"] : [policyDir];
    for (const directory of managedPaths) {
      try { await lstat(directory); return false; }
      catch (error) { if (error.code !== "ENOENT") return false; }
    }
    return true;
  }
  async function setup() {
    if (initialized) return true;
    if (!(await stat(auth).catch(() => null))?.isFile()) return false;
    await mkdir(codexHome, { mode: 0o700 });
    // The host CLI reads and refreshes its own login. Regardless does not read, copy, or mount the file.
    await symlink(auth, join(codexHome, "auth.json"));
    initialized = true;
    return true;
  }
  return {
    async status() {
      if (!await verifyHost()) return { models: [], reason: "Codex is managed on this host; Ask can’t apply its restricted profile." };
      try {
        if (!await setup()) return { models: [], reason: "Codex was found, but Ask couldn’t find its file-based ChatGPT login." };
        const [help, login] = await Promise.all([
          call(["exec", "--help"]).catch(() => ""),
          call(["login", "status", "-c", 'cli_auth_credentials_store="file"'], { includeStderr: true }).catch(() => ""),
        ]);
        if (!["--ignore-user-config", "--output-schema", "--ephemeral", "--ignore-rules"].every(flag => help.includes(flag)))
          return { models: [], reason: "Update the installed Codex CLI to support isolated Ask sessions." };
        if (!/logged in using chatgpt/i.test(login)) return { models: [], reason: "Codex needs its existing ChatGPT login; Ask won’t use an API key automatically." };
        const catalog = await call(["debug", "models", "-c", 'cli_auth_credentials_store="file"'], { timeout: 6_000, outputLimit: 3_000_000 })
          .catch(() => call(["debug", "models", "--bundled"], { timeout: 2_000, outputLimit: 3_000_000 }));
        const models = parseCatalog(catalog);
        return { models, ...(models.length ? {} : { reason: "Codex did not report a selectable model." }) };
      } catch {
        return { models: [], reason: "Codex could not report its available models." };
      }
    },
    async run(model, config) {
      if (!initialized || !modelId.test(model) || !await verifyHost()) throw new Error("Codex is not available for Ask.");
      const schema = join(cwd, "codex-ask-schema.json");
      await writeFile(schema, JSON.stringify(config.schema), { mode: 0o600 });
      const output = await call([
        "exec", ...codexAskPolicy, "-c", 'cli_auth_credentials_store="file"',
        "--output-schema", schema, "--model", model, "-",
      ], { input: config.instructions + "\n\n" + JSON.stringify(config.input), timeout: 20_000 });
      return JSON.parse(output.trim());
    },
  };
}
