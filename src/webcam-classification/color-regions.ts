import type { ColorRegions } from "./color-domain.js";
import { ClassificationError } from "./contract.js";

function keys(input: unknown, allowed: readonly string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((k) => !allowed.includes(k)))
    throw new ClassificationError("Choose a sky region and a ground region in the webcam frame.");
  return input as Record<string, unknown>;
}
export function parseColorRegions(input: unknown): ColorRegions {
  const row = keys(input, ["sky", "ground"]);
  function rect(input: unknown) {
    const { x, y, width, height } = keys(input, ["x", "y", "width", "height"]);
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      ![x, y, width, height].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      width < 0.025 ||
      height < 0.025 ||
      x + width > 1.000000001 ||
      y + height > 1.000000001
    )
      throw new ClassificationError("Draw regions inside the frame, at least 2.5% of its width and height.");
    return { x, y, width, height };
  }
  const sky = rect(row.sky),
    ground = rect(row.ground);
  if (sky.x < ground.x + ground.width && ground.x < sky.x + sky.width && sky.y < ground.y + ground.height && ground.y < sky.y + sky.height)
    throw new ClassificationError("Sky and ground regions must not overlap.");
  return { sky, ground };
}
