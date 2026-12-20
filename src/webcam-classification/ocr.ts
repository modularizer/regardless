/** Parse explicitly labelled instrument text; never infer a reading from scenery. */
import { spawn } from "node:child_process";

export { parseVisibleMeasurement, measurementsFromTranscript, type MeasurementName, type VisibleMeasurement } from "./ocr-domain.js";

export async function tesseractTranscript(imagePath: string, executable = "/usr/bin/tesseract") {
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(executable, [imagePath, "stdout", "-l", "eng", "--psm", "6"], {
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
      env: { LANG: "C.UTF-8", OMP_THREAD_LIMIT: "2" },
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Local OCR timed out."));
    }, 20_000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 32000) {
        child.kill("SIGKILL");
        reject(new Error("OCR output exceeded its size limit."));
      } else chunks.push(chunk);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject((error as NodeJS.ErrnoException).code === "ENOENT" ? new Error("Tesseract is not installed at /usr/bin/tesseract.") : error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
      else reject(new Error("Local OCR failed."));
    });
  });
}
