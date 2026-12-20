/** Check static raster formats and impose storage and decode bounds before recording. */
import { createHash } from "node:crypto";

import { inspectImageDimensions } from "./image-dimensions.js";
export { webcamMaxBytes } from "./image-dimensions.js";
export interface WebcamImage {
  bytes: Buffer;
  sha256: string;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export function inspectImage(bytes: Buffer, declaredMime?: string): WebcamImage {
  return { bytes, ...inspectImageDimensions(bytes, declaredMime), sha256: createHash("sha256").update(bytes).digest("hex") };
}
