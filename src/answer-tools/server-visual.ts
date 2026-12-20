/** Data-only server render. Only internally generated SVG reaches a fixed local encoder. */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverDefaultTheme, type Theme } from "./appearance.js";

import { parseServerVisual, weatherIllustrationSvg, ServerVisualError, validateRenderDimensions, type RenderFormat } from "./visual-svg.js";
export { parseServerVisual, weatherIllustrationSvg, renderFormats, ServerVisualError, type RenderFormat } from "./visual-svg.js";
const maxBytes = 3 * 1024 * 1024;
let encoding = 0;

async function ffmpeg(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/ffmpeg", args, { shell: false, stdio: ["ignore", "pipe", "ignore"], env: { LANG: "C.UTF-8" } });
    const chunks: Buffer[] = [];
    let bytes = 0;
    const fail = (message: string) => new ServerVisualError(message, 503);
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(fail("The local illustration encoder timed out."));
    }, 9000);
    child.stdout.on("data", (part: Buffer) => {
      bytes += part.length;
      if (bytes > maxBytes) {
        child.kill("SIGKILL");
        reject(fail("Encoded illustration exceeded its size limit."));
      } else chunks.push(part);
    });
    child.once("error", () => {
      clearTimeout(timeout);
      reject(fail("The local illustration encoder is unavailable."));
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code !== 0 || !bytes || bytes > maxBytes) reject(fail("The local illustration encoder did not produce the requested format."));
      else resolve(Buffer.concat(chunks));
    });
  });
}
export async function renderServerVisual(input: unknown, personalDefault?: Theme): Promise<{ bytes: Buffer; mime: string }> {
  const v = parseServerVisual(input),
    { format } = v;
  const theme = v.theme ?? personalDefault ?? serverDefaultTheme();
  return encodeVisualFrames(format, 640, 360, (frame) => weatherIllustrationSvg(v, frame, theme));
}
export async function encodeVisualFrames(
  format: RenderFormat,
  width: number,
  height: number,
  frameSvg: (frame: number) => string,
): Promise<{ bytes: Buffer; mime: string }> {
  validateRenderDimensions(format, width, height);
  if (format === "svg") {
    const bytes = Buffer.from(frameSvg(0));
    if (bytes.byteLength > maxBytes) throw new ServerVisualError("The illustration exceeded its size limit.");
    return { bytes, mime: "image/svg+xml" };
  }
  if (encoding >= 2) throw new ServerVisualError("The local illustration encoder is busy.", 429);
  encoding++;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "regardless-visual-"));
    const count = format === "png" ? 1 : 16;
    for (let n = 0; n < count; n++) await writeFile(join(dir, `f${n}.svg`), frameSvg(n), { flag: "wx", mode: 0o600 });
    const output =
      format === "png"
        ? ["-c:v", "png", "-f", "image2pipe"]
        : format === "gif"
          ? ["-loop", "0", "-f", "gif"]
          : [
              "-c:v",
              "libx264",
              "-preset",
              "ultrafast",
              "-pix_fmt",
              "yuv420p",
              "-movflags",
              "frag_keyframe+empty_moov+default_base_moof",
              "-f",
              "mp4",
            ];
    const bytes = await ffmpeg([
      "-nostdin",
      "-hide_banner",
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-framerate",
      "8",
      "-start_number",
      "0",
      "-i",
      join(dir, "f%d.svg"),
      "-frames:v",
      String(count),
      "-threads",
      "1",
      ...output,
      "pipe:1",
    ]);
    return { bytes, mime: format === "mp4" ? "video/mp4" : `image/${format}` };
  } catch (error) {
    if (error instanceof ServerVisualError) throw error;
    throw new ServerVisualError("The local illustration encoder is unavailable.", 503);
  } finally {
    encoding--;
    if (dir)
      await rm(dir, { recursive: true, force: true }).catch(() => console.error("Could not delete local illustration working files."));
  }
}
