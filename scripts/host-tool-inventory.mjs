/** Record executable names on the machine launching Docker, without executing anything. */
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { arch, homedir, platform } from "node:os";
import { delimiter, isAbsolute, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const known = [
  ["host-claude-code", ["claude"]],
  ["host-codex-cli", ["codex"]],
];

function versioned(directory, prefix) {
  try {
    return readdirSync(directory)
      .filter((name) => prefix.test(name))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
      .slice(0, 24)
      .map((name) => join(directory, name));
  } catch {
    return [];
  }
}
function executable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function bundledCodex(home) {
  if (!isAbsolute(home)) return [];
  const suffix = arch() === "arm64" ? "arm64" : arch() === "x64" ? "x86_64" : null;
  if (!suffix || !["linux", "darwin"].includes(platform())) return [];
  const result = [".vscode", ".vscode-insiders", ".vscode-server", ".vscode-server-insiders", ".cursor"]
    .flatMap((editor) => versioned(join(home, editor, "extensions"), /^openai\.chatgpt-\d/))
    .map((directory) => join(directory, "bin", platform() + "-" + suffix, "codex"));
  if (platform() === "darwin") {
    result.push(
      join(home, "Applications", "Codex.app", "Contents", "Resources", "codex"),
      "/Applications/Codex.app/Contents/Resources/codex",
    );
  }
  return result;
}

export function discoverHostToolPaths(path = process.env.PATH ?? "", env = process.env, home = homedir()) {
  const personalBins = isAbsolute(home)
    ? [
        join(home, ".local", "bin"),
        join(home, "bin"),
        join(home, ".npm-global", "bin"),
        join(home, ".volta", "bin"),
        join(home, ".bun", "bin"),
        ...versioned(join(env.NVM_DIR && isAbsolute(env.NVM_DIR) ? env.NVM_DIR : join(home, ".nvm"), "versions", "node"), /^v\d/).map(
          (root) => join(root, "bin"),
        ),
        ...versioned(join(home, ".local", "share", "fnm", "node-versions"), /^v\d/).map((root) => join(root, "installation", "bin")),
        join(home, ".asdf", "shims"),
        join(home, ".local", "share", "mise", "shims"),
        join(home, ".local", "share", "pnpm"),
      ]
    : [];
  const managedBins = [
    env.PNPM_HOME,
    env.VOLTA_HOME && join(env.VOLTA_HOME, "bin"),
    env.BUN_INSTALL && join(env.BUN_INSTALL, "bin"),
    env.NPM_CONFIG_PREFIX && (process.platform === "win32" ? env.NPM_CONFIG_PREFIX : join(env.NPM_CONFIG_PREFIX, "bin")),
  ];
  const npmBin = sep + "node_modules" + sep + ".bin";
  const dirs = [
    ...new Set(
      [...path.split(delimiter).slice(0, 128), ...managedBins, ...personalBins]
        .filter((dir) => typeof dir === "string" && isAbsolute(dir))
        .map(normalize),
    ),
  ].filter((dir) => !dir.replace(/[\\/]+$/, "").endsWith(npmBin));
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".bat", ".com"] : [""];
  const found = new Map();
  for (const [id, names] of known) {
    search: for (const dir of dirs) {
      for (const name of names)
        for (const extension of extensions) {
          const candidate = join(dir, name + extension);
          if (executable(candidate)) {
            found.set(id, candidate);
            break search;
          }
        }
    }
  }
  if (!found.has("host-codex-cli")) {
    const codex = bundledCodex(home).find(executable);
    if (codex) found.set("host-codex-cli", codex);
  }
  return found;
}

export function discoverHostTools(path, env, home) {
  return [...discoverHostToolPaths(path, env, home).keys()];
}

function ensureRealDirectory(path) {
  try {
    mkdirSync(path, { mode: 0o755 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  // In particular, do not mount a symlink to an arbitrary host directory.
  if (!lstatSync(path).isDirectory()) throw new Error("Inventory directory is not a local directory.");
}

export function refreshHostToolInventory({ checkout = root, path = process.env.PATH ?? "" } = {}) {
  let stage;
  try {
    const data = join(checkout, "data");
    ensureRealDirectory(data);
    const directory = join(data, "host-tool-inventory");
    ensureRealDirectory(directory);
    if (readdirSync(directory).some((name) => name !== "tools.json")) return false;
    // Stage outside the shared directory so the container can only read the final file.
    stage = mkdtempSync(join(data, ".host-tool-inventory-"));
    const output = join(stage, "tools.json");
    writeFileSync(output, JSON.stringify({ version: 1, tools: discoverHostTools(path) }) + "\n", { flag: "wx", mode: 0o644 });
    renameSync(output, join(directory, "tools.json"));
    return true;
  } catch {
    // Discovery is best-effort. The launcher proceeds without mounting any inventory on failure.
    return false;
  } finally {
    if (stage) {
      try {
        rmSync(stage, { recursive: true, force: true, maxRetries: 2 });
      } catch {
        // An interrupted cleanup can leave an unmounted temporary directory, never a host secret.
      }
    }
  }
}
