/** Small indexed GIF encoder for internally rendered, opaque weather frames. */
const size = 256;
const colorKey = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

function paletteForFrame(pixels: Uint8ClampedArray) {
  const counts = new Uint32Array(32768), red = new Uint32Array(32768), green = new Uint32Array(32768), blue = new Uint32Array(32768);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!, key = colorKey(r, g, b);
    counts[key]!++; red[key]! += r; green[key]! += g; blue[key]! += b;
  }
  const order = Array.from(counts.keys()).filter(key => counts[key]).sort((a, b) => counts[b]! - counts[a]! || a - b).slice(0, size);
  const table = new Uint8Array(3 * size);
  const indexed = new Int16Array(counts.length).fill(-1);
  order.forEach((key, i) => {
    indexed[key] = i;
    table[i * 3] = Math.round(red[key]! / counts[key]!);
    table[i * 3 + 1] = Math.round(green[key]! / counts[key]!);
    table[i * 3 + 2] = Math.round(blue[key]! / counts[key]!);
  });
  return { table, select(r: number, g: number, b: number) {
    const key = colorKey(r, g, b), found = indexed[key]!;
    if (found >= 0) return found;
    let nearest = 0, distance = Infinity;
    for (let i = 0; i < order.length; i++) {
      const d = (r - table[i * 3]!) ** 2 + (g - table[i * 3 + 1]!) ** 2 + (b - table[i * 3 + 2]!) ** 2;
      if (d < distance) { nearest = i; distance = d; }
    }
    indexed[key] = nearest;
    return nearest;
  } };
}

function compress(indexes: Uint8Array) {
  const clear = 256, end = 257;
  let next = 258, width = 9, bits = 0, packed = 0;
  const bytes: number[] = [], dictionary = new Map<number, number>();
  function write(code: number) {
    packed |= code << bits;
    bits += width;
    while (bits >= 8) { bytes.push(packed & 255); packed >>>= 8; bits -= 8; }
    if (next === (1 << width) && width < 12) width++;
  }
  write(clear);
  let word = indexes[0]!;
  for (let i = 1; i < indexes.length; i++) {
    const nextByte = indexes[i]!, key = (word << 8) | nextByte, existing = dictionary.get(key);
    if (existing !== undefined) { word = existing; continue; }
    write(word);
    if (next === 4096) {
      write(clear);
      dictionary.clear();
      next = 258; width = 9;
    } else dictionary.set(key, next++);
    word = nextByte;
  }
  write(word); write(end);
  if (bits) bytes.push(packed & 255);
  return Uint8Array.from(bytes);
}

const little = (n: number) => [n & 255, (n >> 8) & 255] as const;
export function weatherGif(width: number, height: number, first: Uint8ClampedArray) {
  const palette = paletteForFrame(first), parts: BlobPart[] = [
    "GIF89a", Uint8Array.of(...little(width), ...little(height), 0xf7, 0, 0), palette.table,
    Uint8Array.of(0x21, 0xff, 11), "NETSCAPE2.0", Uint8Array.of(3, 1, 0, 0, 0),
  ];
  let length = 800;
  return {
    add(pixels: Uint8ClampedArray, hundredths: number) {
      const index = new Uint8Array(width * height);
      for (let i = 0, p = 0; i < index.length; i++, p += 4) index[i] = palette.select(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!);
      const bytes = compress(index);
      length += bytes.length + Math.ceil(bytes.length / 255) + 20;
      if (length > 12 * 1024 * 1024) throw new Error("GIF exceeded the export size limit. Use a smaller view or PNG.");
      parts.push(Uint8Array.of(0x21, 0xf9, 4, 4, ...little(hundredths), 0, 0,
        0x2c, 0, 0, 0, 0, ...little(width), ...little(height), 0, 8));
      for (let i = 0; i < bytes.length; i += 255) {
        const chunk = bytes.slice(i, i + 255);
        parts.push(Uint8Array.of(chunk.length), chunk);
      }
      parts.push(Uint8Array.of(0));
    },
    finish() { return new Blob([...parts, Uint8Array.of(0x3b)], { type: "image/gif" }); },
  };
}
