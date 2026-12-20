/** Install a checkout-local launcher without modifying shell startup files or replacing a command. */
import { accessSync, chmodSync, constants, mkdirSync, readlinkSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sourcePath = fileURLToPath(new URL("./reg.mjs", import.meta.url));

function resolvesOnPath(target) {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    const command = resolve(directory || ".", "reg");
    try {
      accessSync(command, constants.X_OK);
    } catch {
      continue;
    }
    try {
      return realpathSync(command) === target;
    } catch {
      return false;
    }
  }
  return false;
}

export function installReg() {
  if (process.platform === "win32") return { status: "unsupported" };
  const dir = resolve(process.env.REGARDLESS_BIN_DIR || join(homedir(), ".local", "bin"));
  const path = join(dir, "reg");
  const target = realpathSync(sourcePath);
  const mode = statSync(target).mode & 0o777;
  if (!(mode & 0o100)) chmodSync(target, mode | 0o100);
  mkdirSync(dir, { recursive: true });
  try {
    // symlink is atomic; an existing file, directory or link is never removed.
    symlinkSync(target, path, "file");
    return { status: "installed", path, onPath: resolvesOnPath(target) };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    try {
      const owned = resolve(dirname(path), readlinkSync(path)) === target;
      if (owned) return { status: "already-installed", path, onPath: resolvesOnPath(target) };
    } catch (linkError) {
      if (linkError?.code !== "EINVAL" && linkError?.code !== "UNKNOWN") throw linkError;
    }
    return { status: "conflict", path, onPath: false };
  }
}
