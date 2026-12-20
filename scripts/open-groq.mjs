/** Help an interactive self-host owner reach Groq without making startup wait for an account. */
import { spawn } from "node:child_process";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parseHostEnv } from "./host-env.mjs";

export const groqKeyPage = "https://console.groq.com/keys";
const keyFields = ["REGARDLESS_GROQ_API_KEY", "GROQ_API_KEY"];

export function groqOpener(platform, env, interactive) {
  if (!interactive || env.CI || env.SSH_CONNECTION || env.SSH_TTY) return null;
  if (platform === "darwin") return "open";
  if (platform === "win32") return "explorer.exe";
  return platform === "linux" && (env.DISPLAY || env.WAYLAND_DISPLAY) ? "xdg-open" : null;
}

async function localEnv(cwd) {
  try {
    const path = join(cwd, ".env");
    const info = await stat(path);
    if (!info.isFile() || info.size > 65_536) return {};
    return parseHostEnv(await readFile(path, "utf8"));
  } catch {
    return {};
  }
}

export async function maybeOpenGroq({
  env = process.env, cwd = process.cwd(), home = homedir(), platform = process.platform,
  interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY), launch = launchDefault,
} = {}) {
  const launcher = groqOpener(platform, env, interactive);
  if (!launcher) return false;
  const values = await localEnv(cwd);
  const mode = env.REGARDLESS_OPEN_GROQ ?? values.REGARDLESS_OPEN_GROQ;
  // A parent environment overrides .env, including an intentionally empty value.
  if (mode === "0" || keyFields.some(key => (env[key] ?? values[key])?.trim())) return false;
  const stateHome = isAbsolute(env.XDG_STATE_HOME ?? "") ? env.XDG_STATE_HOME : join(home, ".local", "state");
  const here = join(stateHome, "regardless");
  const marker = join(here, "groq-key-page-opened");
  let claimed = false;
  if (mode !== "1") {
    try {
      await mkdir(here, { recursive: true, mode: 0o700 });
      const file = await open(marker, "wx", 0o600);
      claimed = true;
      await file.close();
    } catch {
      return false; // Existing claim or a non-writable home should never stop weather.
    }
  }
  let started = false;
  try { started = await launch(launcher, groqKeyPage); }
  catch { /* Opening a browser is optional. */ }
  if (!started && claimed) await unlink(marker).catch(() => {});
  return started;
}

function launchDefault(command, url) {
  return new Promise(resolve => {
    const child = spawn(command, [url], { detached: true, stdio: "ignore", shell: false, windowsHide: true });
    child.once("error", () => resolve(false));
    child.once("spawn", () => { child.unref(); resolve(true); });
  });
}
