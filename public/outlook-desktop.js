/** Wide forecast scene: paint at display density without distorting the weather timeline. */
const clip01 = (v) => Math.max(0, Math.min(1, v));

export function outlookRenderSize(width, height, pixelRatio = 1) {
  const scale = Math.min(pixelRatio || 1, 2, 2048 / width, 1280 / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Translucent atmospheric pigment; the actual card remains the sky's base. */
export function outlookAtmosphere(warmth, cloud, daylight, clear) {
  const sun = clip01(clear), day = clip01(daylight);
  const cloudLight = clip01(cloud) * day;
  return [
    123 + 45 * sun + 16 * warmth,
    133 + 57 * sun + 7 * warmth,
    150 + 58 * sun,
    7 + 29 * cloudLight + 69 * sun,
  ];
}

/** Leave real card background above the paint, even on a different theme. */
export function outlookFadeStops(height, spacious) {
  const gap = spacious ? 9 : 5;
  const fade = spacious ? 31 : 19;
  return [[0, 0], [Math.min(0.20, gap / height), 0],
    [Math.min(0.42, (gap + fade * 0.55) / height), 0.56],
    [Math.min(0.65, (gap + fade) / height), 1]];
}

export function blendOutlookEdges(ctx, width, height, rect, frame, spacious) {
  const veil = ctx.createLinearGradient(0, 0, 0, height);
  for (const [at, alpha] of outlookFadeStops(rect.height, spacious))
    veil.addColorStop(at, `rgba(0,0,0,${alpha})`);
  ctx.save();
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, width, height);
  // The scroll window can end before the canvas does. Soften the visible edge,
  // not just the end of the underlying ribbon.
  if (spacious && frame) {
    const right = clip01((frame.right - rect.left) / rect.width);
    if (right > 0) {
      const fade = Math.min(right * 0.3, 26 / rect.width);
      const edge = ctx.createLinearGradient(0, 0, width, 0);
      edge.addColorStop(0, "#000");
      edge.addColorStop(right - fade, "#000");
      edge.addColorStop(right, "transparent");
      edge.addColorStop(1, "transparent");
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, width, height);
    }
  }
  ctx.restore();
}

export function outlookLayer(width, height) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  return layer;
}

/** Soft ambient spill, not one vertical lighting stripe for each weather hour. */
function outlookAmbient(profiles, x, reach, value) {
  let sum = 0, weight = 0;
  for (let dx = -reach; dx <= reach; dx += 2) {
    const profile = profiles[x + dx];
    if (!profile) continue;
    const k = 1 - Math.abs(dx) / (reach + 2);
    sum += value(profile) * k;
    weight += k;
  }
  return weight ? sum / weight : 0;
}

// Reuse the two temporary buffers so the calendar can scroll without allocating
// a new pair of full-resolution terrain surfaces for every repaint.
const scratch = [];
function scratchLayer(i, width, height) {
  const layer = scratch[i] ??= outlookLayer(width, height);
  if (layer.width !== width) layer.width = width;
  if (layer.height !== height) layer.height = height;
  const ctx = layer.getContext("2d");
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  ctx.globalCompositeOperation = "source-over";
  return layer;
}

export function drawDistantGround(ground, ctx, terrain, profiles, width, height, scaleX, scaleY) {
  if (!terrain) return;
  const layer = scratchLayer(0, ctx.canvas.width, ctx.canvas.height);
  const paint = layer.getContext("2d");
  const { asset, projection: p } = terrain;
  paint.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  paint.imageSmoothingQuality = "high";
  paint.drawImage(ground, p.left, p.top, p.width, p.height);
  if (profiles.some(({ snowDepth }) => snowDepth > 0)) {
    const snow = scratchLayer(1, layer.width, layer.height);
    const mask = snow.getContext("2d");
    mask.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    mask.imageSmoothingQuality = "high";
    mask.drawImage(asset.plate, p.left, p.top, p.width, p.height);
    const tint = mask.createLinearGradient(0, 0, width, 0);
    for (let x = 0; x <= width; x += 4) {
      const cover = outlookAmbient(profiles, x, 6, (v) => clip01(Math.sqrt(Math.max(0, v.snowDepth ?? 0) / 35)));
      tint.addColorStop(x / width, `rgba(0,0,0,${cover * 0.64})`);
    }
    mask.globalCompositeOperation = "destination-in";
    mask.fillStyle = tint;
    mask.fillRect(0, 0, width, height);
    paint.drawImage(snow, 0, 0, width, height);
  }
  paint.globalCompositeOperation = "source-atop";
  const air = paint.createLinearGradient(0, p.top, 0, height);
  air.addColorStop(0, "rgba(111,121,116,0.28)");
  air.addColorStop(0.42, "rgba(75,87,81,0.21)");
  air.addColorStop(1, "rgba(26,41,51,0.40)");
  paint.fillStyle = air;
  paint.fillRect(0, 0, width, height);
  const shade = paint.createLinearGradient(0, 0, width, 0);
  for (let x = 0; x <= width; x += 4) {
    const night = outlookAmbient(profiles, x, 16, (v) => Number(v.night));
    shade.addColorStop(x / width, `rgba(26,35,43,${night * 0.23})`);
  }
  paint.fillStyle = shade;
  paint.fillRect(0, 0, width, height);
  const glints = paint.createLinearGradient(0, 0, width, 0);
  for (let x = 0; x <= width; x += 4) {
    const sun = outlookAmbient(profiles, x, 12, (v) => v.sunlight);
    const moon = outlookAmbient(profiles, x, 12, (v) => v.moon?.brightness ?? 0);
    glints.addColorStop(x / width, `rgba(250,${Math.round(249 - sun * 20)},${Math.round(255 - sun * 47)},${sun * 0.15 + moon * 0.12})`);
  }
  paint.fillStyle = glints;
  paint.fillRect(0, 0, width, height);
  ctx.save();
  ctx.globalAlpha = 0.86;
  ctx.drawImage(layer, 0, 0, width, height);
  ctx.restore();
}

export function outlookCloudShapes(asset, bands, depths, cw, rh, profiles, terrain, aspect) {
  const slices = Array(profiles.length), clouds = [];
  if (!asset) return { slices, clouds };
  for (const [from, to] of bands) {
    const width = to - from;
    const count = Math.max(1, Math.ceil(width / 53));
    const step = width / count;
    for (let i = 0; i < count; i++) {
      const overlap = step * (i % 2 ? 0.28 : 0.35);
      const start = Math.max(from, Math.floor(from + step * i - overlap));
      const end = Math.min(to, Math.ceil(from + step * (i + 1) + overlap));
      let sky = Infinity, cover = 0, wet = false;
      for (let x = start; x < end; x++) {
        sky = Math.min(sky, depths[Math.floor(x / cw)] * rh - 2, terrain?.ridge[x] ?? Infinity);
        cover += profiles[x].cover;
        wet ||= Boolean(profiles[x].kind);
      }
      const span = end - start;
      const top = Math.max(6, Math.min(21, sky * 0.18 + 5)) + (i % 2 ? 3 : 0);
      const height = Math.min(Math.max(7, span * aspect * (asset.height / asset.width)), (sky - top) * 0.72, 36);
      if (height < 3) continue;
      clouds.push({ from: start, width: span, top, height, alpha: (wet ? 0.83 : 0.55 + (cover / span) * 0.25) * (i % 2 ? 0.82 : 1) });
      for (let x = start; x < end; x++) {
        const sx = Math.floor(((x - start + 0.5) / span) * asset.width);
        const base = top + ((asset.last[sx] || asset.height * 0.65) / asset.height) * height - 0.8;
        const depth = depths[Math.floor(x / cw)] * rh;
        if (!slices[x] || base > slices[x].base) slices[x] = {
          horizon: Math.min(depth - 2, terrain?.ridge[x] ?? depth - 2), base,
        };
      }
    }
  }
  return { slices, clouds };
}

export function drawOutlookClouds(cloud, ctx, clouds) {
  ctx.save();
  for (const { from, width, top, height, alpha } of clouds) {
    ctx.globalAlpha = alpha;
    ctx.drawImage(cloud, from, top, width, height);
  }
  ctx.restore();
}

export function outlookWind(reading) {
  const speed = reading?.windKmh;
  if (!Number.isFinite(speed) || speed <= 16.09344) return null;
  const peak = reading.gustKmh;
  const kick = Number.isFinite(peak) && peak - speed >= 16.09344 - 1e-9 ? clip01((peak - speed) / 45) : 0;
  const bearing = reading.windFromDegrees;
  // Meteorological bearings say where air comes from; westerlies blow east.
  const side = Number.isFinite(bearing) ? -Math.sin((bearing * Math.PI) / 180) : 0;
  return { intensity: 0.23 + clip01((speed - 16.09344) / 45) * 0.66, kick, side };
}

export function outlookWindMarkCount(span, intensity) {
  return Math.max(1, Math.round(span * (0.045 + clip01(intensity) * 0.17)));
}

export function paintOutlookWind(ctx, profiles, depths, columnWidth, rowHeight, terrain, wide) {
  const bands = [];
  for (const [x, sample] of profiles.entries()) {
    const column = Math.floor(x / columnWidth);
    if (!sample.wind || !depths[column]) continue;
    const previous = bands.at(-1);
    if (previous?.end === x && previous.column === column) previous.end++;
    else bands.push({ start: x, end: x + 1, column });
  }
  let drawn = 0;
  ctx.save();
  ctx.lineCap = "round";
  for (const { start, end, column } of bands) {
    // Keep the brush inside the time range with a wind reading. The horizontal
    // axis represents time, not a map of where the air is travelling.
    const span = end - start;
    if (span < 2) continue;
    const maxY = depths[column] * rowHeight;
    ctx.save();
    ctx.beginPath();
    ctx.rect(start, 0, span, maxY);
    ctx.clip();
    let strength = 0;
    for (let x = start; x < end; x++) strength += profiles[x].wind.intensity / span;
    const count = outlookWindMarkCount(span, strength);
    for (let i = 0; i < count; i++) {
      const x = start + ((i + 0.5) / count) * span;
      const weather = profiles[Math.floor(x)];
      const { intensity, kick, side } = weather.wind;
      const ridge = terrain?.ridge[Math.floor(x)];
      const floor = Math.min(maxY, ridge ?? maxY);
      if (floor < 21) continue;
      const top = Math.min(floor - 8, 13 + floor * (weather.kind ? 0.58 : 0.42));
      const y = top + Math.sin(x * 0.63) * Math.min(4, floor * 0.09);
      const length = Math.min(span - 2, (wide ? 8 : 7) + intensity * 12 + kick * 9);
      const left = Math.max(start + 0.6, Math.min(x - length * 0.42, end - 0.6 - length));
      const right = left + length;
      const shade = ctx.createLinearGradient(left, 0, right, 0);
      shade.addColorStop(0, "rgba(220,232,244,0)");
      shade.addColorStop(0.55, `rgba(220,232,244,${0.27 + intensity * 0.26})`);
      shade.addColorStop(1, "rgba(220,232,244,0)");
      ctx.strokeStyle = shade;
      ctx.lineWidth = 0.72 + intensity * 0.52;
      const direction = Math.abs(side) >= 0.15 ? Math.sign(side) : 0;
      const sway = (direction || 0.35) * (1.7 + intensity * 2);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.bezierCurveTo(left + length * 0.24, y + sway, right - length * 0.22, y + sway * 0.55, right, y - sway * 0.32);
      if (kick > 0) {
        ctx.moveTo(left + length * 0.21, y + 3.5);
        ctx.quadraticCurveTo(left + length * 0.58, y + 3.5 + sway * 0.75, right, y + 2);
      }
      ctx.stroke();
      drawn += kick > 0 ? 2 : 1;
    }
    ctx.restore();
  }
  ctx.restore();
  return drawn;
}
