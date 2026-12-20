/** Read a bounded JPEG or PNG request body. */
import type { WardrobePhotoType } from "../personal-weather/wardrobe-photo.js";
import { WardrobeError } from "../personal-weather/wardrobe.js";
import { webcamMaxBytes } from "../webcams/images.js";
import type { PhotoRequest } from "./http-types.js";

export async function readPhotoRequest(req: PhotoRequest) {
  const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (type !== "image/jpeg" && type !== "image/png") throw new WardrobeError("Choose a JPEG or PNG photo.", 415);
  const mime: WardrobePhotoType = type;
  if (Number(req.headers["content-length"]) > webcamMaxBytes) throw new WardrobeError("Choose a photo under 3 MiB.", 413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const input of req.iterator({ destroyOnReturn: false })) {
    const chunk = Buffer.isBuffer(input) ? input : Buffer.from(input as Uint8Array);
    size += chunk.length;
    if (size > webcamMaxBytes) {
      req.resume();
      throw new WardrobeError("Choose a photo under 3 MiB.", 413);
    }
    chunks.push(chunk);
  }
  return { bytes: Buffer.concat(chunks, size), mime };
}
