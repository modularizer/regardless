/** Owner-only workflow. No image leaves this process unless the owner chooses a connector. */
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { runConnector } from "../agent-sources/connector.js";
import { Database } from "../storage/database.js";
import { measurementsFromTranscript, tesseractTranscript } from "./ocr.js";
import { classificationTasks, createClassification, decideClassification, submitClassification } from "./store.js";

function required(x: string | undefined) {
  if (!x?.trim()) throw new Error("Missing argument. See docs/WEBCAM_CLASSIFICATION.md.");
  return x;
}
async function resultFile(path: string, noSymlink = false): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (noSymlink ? constants.O_NOFOLLOW : 0));
  try {
    if (!(await file.stat()).isFile()) throw new Error("Use a regular result file.");
    const buffer = Buffer.alloc(16_385);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > 16_384) throw new Error("Classification result exceeds 16 KiB.");
    return JSON.parse(buffer.subarray(0, size).toString("utf8"));
  } finally {
    await file.close();
  }
}
async function writePacket(dir: string, packet: Awaited<ReturnType<typeof createClassification>>) {
  const taskPath = resolve(dir, "task.json");
  await writeFile(taskPath, JSON.stringify(packet.task, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  await writeFile(resolve(dir, packet.task.imageFile), packet.bytes, { mode: 0o600, flag: "wx" });
  return taskPath;
}
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
async function main() {
  const [command, capture, method, classifier, version, dest, option] = process.argv.slice(2);
  if (!["prepare", "list", "submit", "approve", "reject", "fail", "run", "ocr"].includes(command ?? ""))
    throw new Error("Use prepare, list, submit, approve, reject, fail, run, or ocr. See docs/WEBCAM_CLASSIFICATION.md.");
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    if (command === "list") print(await classificationTasks(db, capture));
    else if (command === "submit") print(await submitClassification(db, required(capture), await resultFile(required(method))));
    else if (command === "approve" || command === "reject" || command === "fail")
      print(await decideClassification(db, required(capture), command));
    else if (command === "prepare") {
      const dir = resolve(required(dest));
      await mkdir(dir, { mode: 0o700 });
      let taskId: string | undefined;
      try {
        const packet = await createClassification(db, required(capture), required(method), required(classifier), required(version));
        taskId = packet.task.taskId;
        const taskPath = await writePacket(dir, packet);
        print({ taskId, taskPath });
      } catch (error) {
        if (taskId) await decideClassification(db, taskId, "fail");
        await rm(dir, { force: true, recursive: true });
        throw error;
      }
    } else {
      const ocr = command === "ocr";
      const executable = ocr ? undefined : required(dest);
      if (executable && !isAbsolute(executable)) throw new Error("Choose the absolute path to an operator-approved executable.");
      const auto = (ocr ? classifier : option) === "--auto";
      if (auto && !ocr && method !== "deterministic") throw new Error("Agent results require owner review.");
      const dir = await mkdtemp(resolve(tmpdir(), "weather-classify-"));
      let taskId: string | undefined;
      try {
        const packet = await createClassification(
          db,
          required(capture),
          ocr ? "deterministic" : required(method),
          ocr ? "local-tesseract" : required(classifier),
          ocr ? required(method) : required(version),
        );
        taskId = packet.task.taskId;
        const taskPath = await writePacket(dir, packet);
        let input: unknown;
        if (executable) {
          const result = resolve(dir, "result.json");
          await runConnector(executable, taskPath, result, dir);
          input = await resultFile(result, true);
        } else {
          const transcript = await tesseractTranscript(resolve(dir, packet.task.imageFile));
          const measurements = measurementsFromTranscript(transcript);
          if (!measurements.length) throw new Error("OCR found no unambiguous labelled instrument readings. Nothing was archived.");
          input = { schema: 1, taskId, captureId: packet.task.captureId, sha256: packet.task.sha256, measurements };
        }
        print(await submitClassification(db, taskId, input, auto));
      } catch (error) {
        if (taskId) await decideClassification(db, taskId, "fail");
        throw error;
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    }
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Webcam classification failed.");
  process.exitCode = 1;
});
