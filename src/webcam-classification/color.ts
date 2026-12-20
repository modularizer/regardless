/** Conservative, camera-calibrated color heuristics; no learned model or network. */
import { spawn } from "node:child_process";
import { inspectImage } from "../webcams/images.js";

import type { ColorRaster } from "./color-domain.js";
export { classifyColors, type ColorRaster, type ColorRect, type ColorRegions } from "./color-domain.js";

/** Decode one inspected static frame, through pipes only, with bounded time, bytes and threads. */
export function decodeColorImage(bytes: Buffer): Promise<ColorRaster> {
  const image = inspectImage(bytes);
  const scale = Math.min(1, 256 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale)),
    height = Math.max(1, Math.round(image.height * scale));
  const length = width * height * 3;
  return new Promise((resolve, reject) => {
    const child = spawn(
      "/usr/bin/ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-max_alloc",
        "67108864",
        "-threads",
        "1",
        "-f",
        "image2pipe",
        "-c:v",
        image.mime === "image/png" ? "png" : "mjpeg",
        "-i",
        "pipe:0",
        "-map",
        "0:v:0",
        "-filter_threads",
        "1",
        "-vf",
        `scale=${width}:${height}`,
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "ignore"], shell: false },
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Webcam image decode timed out."));
    }, 4000);
    const chunks: Buffer[] = [];
    let size = 0;
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("Local ffmpeg is unavailable."));
    });
    child.stdin.on("error", () => {
      /* FFmpeg can reject damaged bytes before they finish writing. */
    });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > length) {
        child.kill("SIGKILL");
        reject(new Error("Webcam decoder exceeded its output limit."));
        return;
      }
      chunks.push(chunk);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || size !== length) {
        reject(new Error("Could not decode this webcam snapshot."));
        return;
      }
      resolve({ width, height, rgb: Buffer.concat(chunks, size) });
    });
    child.stdin.end(image.bytes);
  });
}
