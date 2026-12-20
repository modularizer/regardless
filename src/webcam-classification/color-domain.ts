/** Conservative, camera-calibrated color heuristics; no learned model or network. */

export interface ColorRaster {
  width: number;
  height: number;
  rgb: Uint8Array;
}
export interface ColorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface ColorRegions {
  sky: ColorRect;
  ground: ColorRect;
}
const limit = 262144;
function stats(raster: ColorRaster, rect: ColorRect) {
  const { x, y, width, height } = rect;
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1.000000001 ||
    y + height > 1.000000001
  )
    throw new Error("Choose a region inside the webcam image.");
  const left = Math.floor(x * raster.width),
    top = Math.floor(y * raster.height);
  const right = Math.min(raster.width, Math.ceil((x + width) * raster.width)),
    bottom = Math.min(raster.height, Math.ceil((y + height) * raster.height));
  let n = 0,
    sum = 0,
    squares = 0,
    blue = 0,
    pale = 0,
    snow = 0,
    clipped = 0,
    dark = 0,
    colored = 0;
  for (let row = top; row < bottom; row++)
    for (let col = left; col < right; col++) {
      const offset = (row * raster.width + col) * 3;
      const r = raster.rgb[offset]!,
        g = raster.rgb[offset + 1]!,
        b = raster.rgb[offset + 2]!;
      const light = 0.213 * r + 0.715 * g + 0.072 * b,
        chroma = Math.max(r, g, b) - Math.min(r, g, b);
      n++;
      sum += light;
      squares += light ** 2;
      if (light < 52) dark++;
      if (Math.min(r, g, b) >= 248) clipped++;
      if (b - r >= 27 && g - r >= 5 && b >= 111) blue++;
      if (light >= 105 && chroma <= 28) pale++;
      if (light >= 153 && light < 248 && chroma <= 42 && b >= r - 11 && g >= r - 14) snow++;
      if (light >= 62 && chroma >= 34 && (b < r + 14 || g > b + 8)) colored++;
    }
  if (n < 16) throw new Error("Choose a region covering at least 16 pixels.");
  const mean = sum / n;
  return {
    pixels: n,
    meanLuma: mean,
    lumaContrast: Math.sqrt(Math.max(0, squares / n - mean ** 2)),
    blueFraction: blue / n,
    paleFraction: pale / n,
    snowLikeFraction: snow / n,
    clippedFraction: clipped / n,
    darkFraction: dark / n,
    coloredFraction: colored / n,
  };
}
export function classifyColors(raster: ColorRaster, regions: ColorRegions) {
  if (
    !Number.isInteger(raster.width) ||
    !Number.isInteger(raster.height) ||
    raster.width < 1 ||
    raster.height < 1 ||
    raster.width * raster.height > limit ||
    !(raster.rgb instanceof Uint8Array) ||
    raster.rgb.length !== raster.width * raster.height * 3
  )
    throw new Error("Expected a bounded RGB raster.");
  const skyStats = stats(raster, regions.sky),
    groundStats = stats(raster, regions.ground);
  let sky: "clear" | "partly-cloudy" | "overcast" | "uncertain" = "uncertain";
  let snowCover: "none-visible" | "patchy" | "continuous" | "uncertain" = "uncertain";
  const usableSky = skyStats.meanLuma >= 77 && skyStats.darkFraction < 0.35 && skyStats.clippedFraction < 0.3;
  if (usableSky) {
    if (skyStats.blueFraction >= 0.72 && skyStats.paleFraction < 0.24) sky = "clear";
    else if (skyStats.blueFraction >= 0.16 && skyStats.paleFraction >= 0.17 && skyStats.lumaContrast >= 10) sky = "partly-cloudy";
    else if (skyStats.paleFraction >= 0.78 && skyStats.blueFraction < 0.07 && skyStats.meanLuma < 232) sky = "overcast";
  }
  if (usableSky && groundStats.meanLuma >= 66 && groundStats.darkFraction < 0.42 && groundStats.clippedFraction < 0.15) {
    const { snowLikeFraction: s, coloredFraction: c, lumaContrast: t } = groundStats;
    if (s <= 0.04 && c >= 0.32) snowCover = "none-visible";
    else if (s >= 0.18 && s < 0.78 && c >= 0.15 && t >= 22) snowCover = "patchy";
    else if (s >= 0.88 && c < 0.08 && t >= 6 && t <= 32) snowCover = "continuous";
  }
  return {
    sky,
    snowCover,
    evidence: {
      sky: skyStats,
      ground: groundStats,
      daylightUsable: usableSky,
      scope: "Visible calibrated regions only; snow-like colors can be caused by other pale surfaces.",
    },
  };
}
