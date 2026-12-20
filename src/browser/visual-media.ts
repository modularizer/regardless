/** Render only validated component/view recipes, entirely on the device. */
import { componentCatalog } from "../answer-tools/component-library.js";
import { prepareVisualSelection } from "../answer-tools/visual-selection.js";
import { validateRenderDimensions, type VisualFrames } from "../answer-tools/visual-svg.js";
import { parseVisualGet, visualGetMaxBytes } from "../answer-tools/visual-get.js";
import { weatherGif } from "./render-gif.js";
import type { Theme } from "../answer-tools/appearance-domain.js";

export { componentCatalog };
export const maxRecipeBytes = visualGetMaxBytes;
const frameCount = 16, tick = 125, maxBytes = 12 * 1024 * 1024;
let encoding = false;
export function parseLocalVisualFragment(fragment: string) {
  if (!fragment.startsWith("#") || fragment.length === 1) throw new Error("A render recipe is required.");
  const { visual, boardId } = parseVisualGet("/agentVisual?" + fragment.slice(1));
  if (boardId !== undefined || Object.hasOwn(visual, "fromBoard")) throw new Error("A private agent board requires the hosted gateway.");
  return visual;
}
const svgBlob = (frames: VisualFrames, frame = 0) => {
  const result = new Blob([frames.frameSvg(frame)], { type: "image/svg+xml" });
  if (result.size > 3 * 1024 * 1024) throw new Error("SVG exceeded the export size limit.");
  return result;
};
async function image(blob: Blob) {
  const url = URL.createObjectURL(blob), element = new Image();
  try { element.src = url; await element.decode(); return element; }
  finally { URL.revokeObjectURL(url); }
}
export function previewBrowserVisual(recipe: unknown, theme?: Theme) {
  const frames = prepareVisualSelection(recipe, theme);
  validateRenderDimensions(frames.format, frames.width, frames.height);
  return svgBlob(frames);
}
function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((done, failed) => canvas.toBlob(blob => blob ? done(blob) : failed(new Error("Could not encode PNG.")), "image/png"));
}
const videoMime = () => typeof MediaRecorder === "undefined" ? undefined :
  ["video/mp4;codecs=avc1.42001E", "video/mp4"].find(type => MediaRecorder.isTypeSupported(type));
export const browserMp4Supported = () => typeof HTMLCanvasElement.prototype.captureStream === "function" && Boolean(videoMime());
const delay = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
  function abort() { clearTimeout(timer); reject(signal?.reason); }
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
});
async function video(canvas: HTMLCanvasElement, draw: CanvasRenderingContext2D, frames: VisualFrames, signal?: AbortSignal) {
  const mimeType = videoMime();
  if (!mimeType || !browserMp4Supported()) throw new Error("MP4 export is not supported in this browser. Choose GIF instead.");
  const images: HTMLImageElement[] = [];
  for (let n = 0; n < frameCount; n++) { signal?.throwIfAborted(); images.push(await image(svgBlob(frames, n))); }
  draw.drawImage(images[0]!, 0, 0);
  const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  let recorder: MediaRecorder | undefined;
  try {
    if (!track || typeof track.requestFrame !== "function") throw new Error("This browser cannot record a canvas.");
    const active = recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000 });
    let size = 0;
    const output = new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      active.ondataavailable = event => {
        size += event.data.size;
        if (size <= maxBytes) chunks.push(event.data);
      };
      active.onerror = () => reject(new Error("The browser MP4 encoder failed."));
      active.onstop = () => {
        if (size && size <= maxBytes && active.mimeType.startsWith("video/mp4")) resolve(new Blob(chunks, { type: "video/mp4" }));
        else reject(new Error("Could not encode a valid MP4 within the export size limit."));
      };
    });
    // The rejection may arrive while presenting frames; the caller still gets it below.
    void output.catch(() => {});
    active.start();
    const start = performance.now();
    for (let n = 0; n < images.length; n++) {
      await delay(Math.max(0, start + n * tick - performance.now()), signal);
      if (active.state !== "recording") break;
      track.requestFrame();
      draw.drawImage(images[n]!, 0, 0);
    }
    await delay(Math.max(0, start + images.length * tick - performance.now()), signal);
    if (active.state === "recording") active.stop();
    return await output;
  } finally {
    if (recorder?.state === "recording") recorder.stop();
    for (const item of stream.getTracks()) item.stop();
  }
}

export async function exportBrowserVisual(recipe: unknown, theme?: Theme, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const frames = prepareVisualSelection(recipe, theme);
  const { format, width, height } = frames;
  validateRenderDimensions(format, width, height);
  if (format === "svg") return svgBlob(frames);
  if (encoding) throw new Error("Wait for the current export to finish.");
  encoding = true;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  try {
    const draw = canvas.getContext("2d", { alpha: false, willReadFrequently: format === "gif" });
    if (!draw) throw new Error("This device could not create the export canvas.");
    if (format === "mp4") return await video(canvas, draw, frames, signal);
    const paint = async (n: number) => {
      signal?.throwIfAborted();
      draw.fillStyle = "#ffffff"; draw.fillRect(0, 0, width, height);
      draw.drawImage(await image(svgBlob(frames, n)), 0, 0);
    };
    await paint(0);
    if (format === "png") return await png(canvas);
    const first = draw.getImageData(0, 0, width, height).data;
    const gif = weatherGif(width, height, first);
    gif.add(first, 12);
    for (let n = 1; n < frameCount; n++) {
      await paint(n);
      gif.add(draw.getImageData(0, 0, width, height).data, n % 2 ? 13 : 12);
    }
    return gif.finish();
  } finally { canvas.width = canvas.height = 0; encoding = false; }
}
