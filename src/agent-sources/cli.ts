/** Trusted operator CLI; the app never runs agent-supplied code or a shell command. */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { Database } from "../storage/database.js";
import { inspectImage, webcamMaxBytes } from "../webcams/images.js";
import { remoteSnapshot, snapshotUrl } from "../webcams/source.js";
import { createCaptureTask, parseCaptureResult, parseSourceRegistry, type CaptureTask } from "./contract.js";
import { runConnector } from "./connector.js";
import { claim, decide, fail, getClaimedTask, queue, status, submit } from "./jobs.js";

async function boundedRead(path: string, max: number, noSymlink = false) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (noSymlink ? constants.O_NOFOLLOW : 0));
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > max) throw new Error("Use a bounded regular file");
    const bytes = Buffer.alloc(max + 1);
    let size = 0;
    while (size <= max) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > max) throw new Error("File exceeds its allowed size");
    return bytes.subarray(0, size);
  } finally {
    await file.close();
  }
}
async function json(path: string): Promise<unknown> {
  return JSON.parse((await boundedRead(path, 400_000)).toString("utf8"));
}
function need(s: string | undefined): string {
  if (!s?.trim()) throw new Error("Missing command argument. See docs/SOURCE_CAPTURE.md");
  return s;
}
function print(x: unknown) {
  console.log(JSON.stringify(x, null, 2));
}

async function webcam(db: Database, job: NonNullable<Awaited<ReturnType<typeof claim>>>) {
  try {
    const { task, leaseToken } = job;
    const image = await remoteSnapshot(snapshotUrl(task.source.url));
    return await submit(
      db,
      task.id,
      leaseToken,
      {
        version: 1,
        kind: "webcam",
        taskId: task.id,
        sourceId: task.source.id,
        location: task.location,
        observedUrl: task.source.url,
        capturedAt: new Date().toISOString(),
        imageFile: image.mime === "image/png" ? "snapshot.png" : "snapshot.jpg",
      },
      image,
    );
  } catch (error) {
    await fail(db, job.task.id, job.leaseToken);
    throw error;
  }
}

async function browserResult(db: Database, task: CaptureTask, token: string, path: string, noSymlink = false) {
  if (task.source.mode !== "browser") throw new Error("Use the automated webcam runner for this task");
  const result = parseCaptureResult(JSON.parse((await boundedRead(path, 400_000, noSymlink)).toString("utf8")), task);
  const image =
    result.kind === "webcam" ? inspectImage(await boundedRead(resolve(dirname(path), result.imageFile), webcamMaxBytes, true)) : undefined;
  return submit(db, task.id, token, result, image);
}

async function main() {
  const [command, a, b, c, d, e, f] = process.argv.slice(2);
  if (command === "validate") {
    const sources = parseSourceRegistry(await json(need(a)));
    print({ valid: true, sources: sources.map(({ id, kind, mode, policy }) => ({ id, kind, mode, policy })) });
    return;
  }
  if (!["queue", "claim", "submit", "inspect", "approve", "reject", "fail", "run-webcam", "run-browser"].includes(command ?? "")) {
    throw new Error(
      "Use validate, queue, claim, submit, inspect, approve, reject, fail, run-webcam, or run-browser. See docs/SOURCE_CAPTURE.md",
    );
  }
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    if (command === "queue") {
      const source = parseSourceRegistry(await json(need(a))).find((row) => row.id === need(b));
      if (!source) throw new Error("Source is not listed in the operator-approved registry");
      if (source.mode === "automated" && source.kind !== "webcam")
        throw new Error("Use browser mode for custom forecast sites; use the Weather.gov collector for deterministic published forecasts");
      if (source.kind === "webcam" && !/^[a-z0-9][a-z0-9-]{0,47}$/.test(source.id))
        throw new Error("Webcam source ID must be at most 48 lowercase letters, digits or hyphens");
      const task: CaptureTask = createCaptureTask(source, {
        id: randomUUID(),
        location: { label: need(e), latitude: Number(need(c)), longitude: Number(need(d)) },
        requestedAt: new Date().toISOString(),
      });
      print({ queued: await queue(db, task, f === "--scheduled"), id: task.id });
    } else if (command === "claim") print(await claim(db, "browser"));
    else if (command === "submit") {
      const id = need(a),
        token = need(b),
        path = need(c),
        task = await getClaimedTask(db, id, token);
      print({ state: await browserResult(db, task, token, path) });
    } else if (command === "run-browser") {
      const executable = need(a);
      const job = await claim(db, "browser", b);
      if (!job) {
        print(null);
        return;
      }
      const spool = await mkdtemp(resolve(tmpdir(), "regardless-capture-"));
      try {
        const taskPath = resolve(spool, "task.json"),
          resultPath = resolve(spool, "result.json");
        await writeFile(taskPath, JSON.stringify(job.task), { mode: 0o600, flag: "wx" });
        await runConnector(executable, taskPath, resultPath, spool);
        print({ id: job.task.id, state: await browserResult(db, job.task, job.leaseToken, resultPath, true) });
      } catch (error) {
        await fail(db, job.task.id, job.leaseToken);
        throw error;
      } finally {
        await rm(spool, { recursive: true, force: true });
      }
    } else if (command === "inspect") print(await status(db, a, true));
    else if (command === "approve" || command === "reject") {
      await decide(db, need(a), command === "approve");
      print({ state: command === "approve" ? "archived" : "rejected" });
    } else if (command === "fail") {
      await fail(db, need(a), need(b));
      print({ state: "failed" });
    } else if (command === "run-webcam") {
      const job = await claim(db, "automated", a);
      print(job ? { id: job.task.id, state: await webcam(db, job) } : null);
    }
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Capture operation failed");
  process.exitCode = 1;
});
