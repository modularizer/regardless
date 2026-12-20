/** Trusted operator-launched connector, separate from the HTTP process. */
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";

export async function runConnector(executable: string, taskPath: string, resultPath: string, cwd: string) {
  if (!isAbsolute(executable)) throw new Error("The owner-approved connector must be an absolute executable path");
  // No inherited DB URL or service tokens; connectors authenticate under their own account.
  const env = Object.fromEntries(
    ["HOME", "PATH", "LANG", "LC_ALL", "TERM"].flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
  await new Promise<void>((done, fail) => {
    const child = spawn(executable, [taskPath, resultPath], {
      shell: false,
      stdio: "ignore",
      env,
      cwd,
      detached: process.platform !== "win32",
    });
    const stop = () => {
      if (!child.pid) return;
      if (process.platform === "win32") child.kill("SIGKILL");
      else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH")
            fail(error instanceof Error ? error : new Error("Connector could not be stopped", { cause: error }));
        }
      }
    };
    const timeout = setTimeout(() => {
      stop();
      fail(new Error("Browser connector exceeded its five-minute budget"));
    }, 300_000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      fail(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      stop(); // Close surviving browser subprocesses; a connector must finish writing before exit.
      if (code === 0) done();
      else fail(new Error("Browser connector failed. No capture was submitted."));
    });
  });
}
