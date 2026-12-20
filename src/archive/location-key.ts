/** Stable coordinates used by both archive runtimes. */
export interface CaptureLocation { latitude: number; longitude: number }
export function locationKey({ latitude, longitude }: CaptureLocation): string {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
    throw new Error("Invalid capture coordinates");
  const fixed = (x: number) => Number(x.toFixed(4)).toFixed(4);
  return fixed(latitude) + "," + fixed(longitude);
}
