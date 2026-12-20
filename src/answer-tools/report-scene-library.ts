/** Original editorial landscapes. All SVG geometry and color data is first-party and deterministic. */
const moods = [
  ["daybreak", "daybreak", "#565582", "#ffb088", "#ffe4a5", "#8f859e", "#665d82", "#293e53", "#d48d7a"],
  ["clear", "clear skies", "#1d608c", "#93d6df", "#ffffcf", "#709dad", "#436877", "#153f46", "#57a7b0"],
  ["overcast", "overcast", "#4b5568", "#c2cec7", "#dfe3cd", "#8395a1", "#596e79", "#2c424a", "#829e9b"],
  ["rain", "rain", "#28324b", "#7e9fa9", "#c7d9e3", "#668899", "#485972", "#263e52", "#538093"],
  ["snow", "snow", "#283d69", "#b3d0df", "#ebf8ff", "#b8d8e4", "#839eae", "#314c60", "#b2d3db"],
  ["golden", "golden hour", "#4b344a", "#f2ac75", "#ffe9af", "#bf7c76", "#885e65", "#3f3c51", "#c18b7a"],
  ["blue-hour", "blue hour", "#28294d", "#8d9bd0", "#feeec2", "#677aab", "#465578", "#252d4a", "#697ca6"],
  ["starlight", "starlight", "#17192e", "#444773", "#fbf7ce", "#4c5581", "#384267", "#192235", "#4b6284"],
] as const;
const motifs = [
  [
    "granite-pass",
    "Granite pass",
    "Mountains",
    "mountain",
    "M0 190 58 162 127 185 210 101 259 150 355 59 395 86 418 80 532 173 582 122 720 177V260H0Z",
    "M225 145 355 59 395 86 418 80 483 134 434 117 417 126 392 100 365 115 352 93 324 127 306 114Z",
  ],
  [
    "high-sierra",
    "High Sierra",
    "Mountains",
    "mountain",
    "M0 174 92 139 163 182 228 124 268 120 339 94 365 44 399 90 445 113 467 109 550 175 610 144 720 185V260H0Z",
    "M271 120 339 94 365 44 399 90 445 113 467 109 488 123 442 125 424 111 398 119 371 86 357 107 342 105 330 122Z",
  ],
  [
    "volcano",
    "Volcanic cone",
    "Mountains",
    "mountain",
    "M0 197Q130 186 225 139L307 61 369 56 443 137Q535 189 720 199V260H0Z",
    "M267 99 307 61 369 56 405 95 371 87 358 95 333 72 319 93 301 86Z",
  ],
  [
    "canyonlands",
    "Canyonlands",
    "Deserts",
    "canyon",
    "M0 124 76 124 104 137 123 184 200 192 236 151 298 151 327 179 374 170 407 99 467 99 486 143 507 150 530 178 596 178 624 154 720 154V260H0Z",
    "M0 131H72l29 15m139 12h53m122-49h47m168 53h90",
  ],
  ["dunes", "Dune sea", "Deserts", "dune", "M0 177Q104 64 225 157T439 149Q554 83 720 155V260H0Z", "M0 212Q210 132 330 175T720 169V260H0Z"],
  [
    "pine-ridge",
    "Pine ridge",
    "Woodlands",
    "trees",
    "M0 175 74 157 135 174 201 126 286 148 349 113 445 171 537 149 618 174 720 153V260H0Z",
    "M0 205Q174 145 306 193T720 177V260H0Z",
  ],
  [
    "birch-creek",
    "Birch creek",
    "Woodlands",
    "birch",
    "M0 175 94 161 154 132 218 167 316 154 426 169 537 127 618 156 720 144V260H0Z",
    "M0 216Q126 183 308 201T720 180V260H0Z",
  ],
  [
    "redwood-grove",
    "Redwood grove",
    "Woodlands",
    "grove",
    "M0 178Q93 117 193 152T358 158Q562 106 720 167V260H0Z",
    "M0 219Q182 175 309 193T720 176V260H0Z",
  ],
  [
    "lakeshore",
    "Mirror lakeshore",
    "Waterways",
    "water",
    "M0 153 67 137 117 150 188 112 259 130 346 88 414 122 476 119 563 149 640 132 720 165V216H0Z",
    "M0 174 126 153 218 171 309 141 357 159 449 146 570 167 630 149 720 158V234H0Z",
  ],
  [
    "salt-marsh",
    "Salt marsh",
    "Waterways",
    "marsh",
    "M0 153Q94 125 161 144T380 142Q573 120 720 148V231H0Z",
    "M0 188Q168 165 280 183T720 165V260H0Z",
  ],
  [
    "sea-cliffs",
    "Sea cliffs",
    "Coast",
    "cliffs",
    "M0 150 88 140 115 149 202 151 231 130 288 124 328 138 345 168 374 188H0Z",
    "M0 163 123 160 210 178 246 146 271 147 280 184 309 200H0Z",
  ],
  [
    "surf-break",
    "Surf break",
    "Coast",
    "surf",
    "M0 159Q129 148 205 156Q281 141 365 153T720 155V217H0Z",
    "M0 191Q82 173 179 186T362 189Q522 150 720 172V232H0Z",
  ],
  [
    "orchard",
    "Hillside orchard",
    "Countryside",
    "orchard",
    "M0 171Q138 107 271 161T485 143Q624 112 720 150V260H0Z",
    "M0 199Q107 157 224 185T454 168Q565 139 720 192V260H0Z",
  ],
  [
    "meadow",
    "Open meadow",
    "Countryside",
    "meadow",
    "M0 160Q95 137 210 160T405 155Q587 109 720 148V260H0Z",
    "M0 190Q124 175 208 187T444 169Q590 145 720 192V260H0Z",
  ],
  [
    "skyline",
    "River skyline",
    "Settlements",
    "city",
    "M0 183 154 147 258 159 386 135 574 148 720 114V260H0Z",
    "M0 209Q112 184 240 190T720 174V260H0Z",
  ],
  [
    "village",
    "Hillside village",
    "Settlements",
    "village",
    "M0 173Q192 128 328 169T549 145Q636 128 720 153V260H0Z",
    "M0 218Q177 162 291 190T720 168V260H0Z",
  ],
] as const;

const entries = motifs.flatMap((motif, index) =>
  moods.map((mood, variant) => ({
    id: `${motif[0]}-${mood[0]}`,
    label: `${motif[1]} · ${mood[1]}`,
    category: motif[2],
    tags: [motif[0], mood[0], mood[1]],
    index,
    variant,
  })),
);
const byId = new Map(entries.map((entry) => [entry.id, entry]));
export const reportSceneLibrary = entries.map(({ id, label, category, tags }) => ({ id, label, category, tags }));

const path = (d: string, fill: string, extra = "") => `<path d="${d}" fill="${fill}" ${extra}/>`;
const stroke = (d: string, color: string, width: number, opacity: number) =>
  path(d, "none", `stroke="${color}" stroke-width="${width}" opacity="${opacity}" stroke-linecap="round"`);
const circle = (x: number, y: number, r: number, fill: string, opacity = 1) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"/>`;
const rect = (x: number, y: number, w: number, h: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;

export function renderReportScene(id: unknown): string | undefined {
  const item = typeof id === "string" ? byId.get(id) : undefined;
  if (!item) return undefined;
  const motif = motifs[item.index],
    mood = moods[item.variant];
  if (!motif || !mood) return undefined;
  const [, , , kind, ridge, detail] = motif;
  const [weather, , sky, horizon, light, far, near, ink, water] = mood;
  let seed = (item.index + 1) * 977 + (item.variant + 1) * 259;
  const rand = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % n;
  };
  const pieces: string[] = [];
  const xSun = kind === "mountain" ? 543 : 462 + (item.index % 5) * 40;
  const ySun = weather === "clear" ? 50 : weather === "starlight" || weather === "blue-hour" ? 57 : 96;
  const night = weather === "blue-hour" || weather === "starlight";
  const wet = weather === "rain",
    snow = weather === "snow";
  const flat = weather === "overcast";
  const stripe = night ? "#dfebf3" : light;
  const foreground = kind === "dune" || kind === "canyon" ? "#a36951" : snow ? far : ink;
  pieces.push(rect(0, 0, 720, 260, "url(#sky)"));
  if (night) {
    for (let i = 0; i < 65; i++) pieces.push(circle(rand(720), rand(141), 0.4 + rand(6) / 10, stripe, 0.35 + rand(6) / 10));
  }
  if (!wet && !snow && !flat) {
    pieces.push(circle(xSun, ySun, 100, "url(#glow)"));
    pieces.push(night ? path(`M${xSun + 3} ${ySun - 18}a21 21 0 1 0 20 28 20 20 0 0 1-20-28Z`, light) : circle(xSun, ySun, 24, light));
  }
  if (wet || snow || flat) {
    for (let n = 0; n < 10; n++) {
      const x = n * 76 - 17,
        y = 32 + rand(66);
      pieces.push(stroke(`M${x} ${y}q44 -13 93 0`, near, 8 + rand(16), 0.26));
    }
  } else {
    for (let n = 0; n < 8; n++) {
      const x = rand(690),
        y = 31 + rand(83);
      pieces.push(stroke(`M${x} ${y}q17 -3 ${40 + rand(72)} 0`, light, 1, 0.3));
    }
  }
  pieces.push(path(ridge, far));
  pieces.push(
    kind === "canyon"
      ? stroke(detail, light, 2, 0.64)
      : path(detail, kind === "mountain" ? (snow || night ? "#dae8ec" : light) : near, `opacity="${kind === "mountain" ? ".76" : "1"}"`),
  );
  const wetland = ["water", "marsh", "cliffs", "surf", "city", "birch"].includes(kind);
  if (wetland) {
    pieces.push(
      path(
        kind === "birch"
          ? "M292 260c62-29 114-38 127-54 3-9-14-13-22-16 22 3 39 8 36 19-10 16-32 27-57 51Z"
          : kind === "cliffs"
            ? "M230 189q195-44 490-30v101H196Z"
            : "M0 186Q151 182 270 181T720 170V260H0Z",
        water,
      ),
    );
    for (let i = 0; i < 44; i++) {
      const y = 180 + rand(79),
        x = kind === "cliffs" ? 282 + rand(438) : kind === "birch" ? 345 + rand(65) : rand(720);
      pieces.push(stroke(`M${x} ${y}h${4 + rand(26)}`, light, 1, 0.13 + rand(14) / 50));
    }
  } else if (kind === "dune" || kind === "canyon") {
    pieces.push(
      path(
        kind === "dune"
          ? "M0 240Q140 162 271 203T556 185Q641 169 720 196V260H0Z"
          : "M0 208 159 196 224 210 353 199 432 220 610 184 720 208V260H0Z",
        foreground,
      ),
    );
    for (let i = 0; i < 14; i++) pieces.push(stroke(`M${rand(650)} ${190 + rand(70)}q17 -5 46 0`, light, 1, 0.35));
  } else {
    pieces.push(path("M0 223Q118 171 249 209T487 184Q581 184 720 201V260H0Z", foreground));
    const trail =
      kind === "mountain"
        ? "M166 260q100-32 160-39 39-4 57-27-3 23-47 34-64 10-98 32Z"
        : "M321 260q63-23 80-46 10-17-25-27 55 11 48 32-10 22-45 41Z";
    pieces.push(path(trail, snow ? "#e0edf1" : near));
  }
  if (kind === "trees" || kind === "mountain" || kind === "birch" || kind === "grove" || kind === "orchard") {
    const count = kind === "grove" ? 21 : kind === "orchard" ? 44 : 69;
    for (let i = 0; i < count; i++) {
      const x = rand(720),
        y = 180 + rand(90);
      if (x > 270 && x < 450 && kind !== "orchard") continue;
      const h = (kind === "grove" ? 45 : kind === "birch" ? 27 : 7) + rand(kind === "grove" ? 103 : kind === "birch" ? 44 : 34);
      if (kind === "grove") {
        const slender = x % 3 === 0 ? 5 : 10,
          top = y - h;
        pieces.push(
          path(
            `M${x - slender} ${y}q${slender * 0.6} -${h * 0.42} ${slender * 0.53} -${h}h${slender * 0.94}q0 ${h * 0.58} ${slender * 0.59} ${h}Z`,
            ink,
          ),
        );
        pieces.push(stroke(`M${x} ${top + 15}v${h - 18}`, near, 1.4, 0.68));
        for (let branch = 0; branch < 4; branch++) {
          const by = top + 17 + branch * 11,
            bw = 12 + rand(21);
          pieces.push(
            path(`M${x - bw} ${by + 2}q${bw} -8 ${bw} -15q${bw * 0.42} 11 ${bw} 12q-${bw} 5 -${bw * 2} 3Z`, branch % 2 ? near : ink),
          );
        }
      } else if (kind === "birch") {
        pieces.push(
          stroke(
            `M${x} ${y}l${rand(12) - 6} -${h} m0 14l-11 -12m11 12 13-12`,
            kind === "birch" ? "#eaded3" : ink,
            kind === "birch" ? 2 : 4 + rand(7),
            0.81,
          ),
        );
        if (kind === "birch") pieces.push(stroke(`M${x - 1} ${y - 17}l4 -1m-5 -8 4 -1`, ink, 1, 0.8));
      } else if (kind === "orchard") {
        pieces.push(stroke(`M${x} ${y}v-11`, ink, 1.4, 0.9), circle(x, y - 15, 4 + rand(5), i % 3 === 0 ? far : near));
      } else {
        const width = h * 0.23;
        pieces.push(
          path(
            `M${x} ${y - h}l${width * 0.75} ${h * 0.55}h-${width * 0.2}l${width * 0.48} ${h * 0.37}h-${width * 2.06}l${width * 0.48} -${h * 0.37}h-${width * 0.2}Z`,
            i % 4 === 0 ? near : ink,
          ),
        );
      }
    }
  }
  if (kind === "city" || kind === "village") {
    for (let i = 0; i < (kind === "city" ? 37 : 12); i++) {
      const x = kind === "city" ? i * 20 : 24 + i * 57,
        y = kind === "city" ? 185 : 189 + rand(27),
        h = kind === "city" ? 27 + rand(55) : 8 + rand(15),
        w = 9 + rand(11);
      pieces.push(rect(x, y - h, w, h, ink));
      if (kind === "village") pieces.push(path(`M${x - 3} ${y - h}l${w / 2 + 3} -7 ${w / 2 + 3} 7Z`, near));
      for (let j = 0; j < (kind === "city" ? 5 : 1); j++) pieces.push(rect(x + 3, y - h + 5 + j * 6, 2, 2, light));
    }
  }
  if (kind === "surf") for (let i = 0; i < 6; i++) pieces.push(stroke(`M0 ${201 + i * 10}q150 -7 333 3t387 -8`, light, 1 + (i % 3), 0.58));
  if (kind === "marsh" || kind === "meadow")
    for (let i = 0; i < 93; i++) {
      const x = rand(720),
        y = 202 + rand(65);
      pieces.push(stroke(`M${x} ${y}q1 -5 ${rand(7) - 3} -${4 + rand(17)}m1 8 4-5`, i % 3 === 0 ? far : ink, 0.8, 0.84));
    }
  if (wet || snow)
    for (let i = 0; i < (snow ? 66 : 87); i++) {
      const x = rand(720),
        y = rand(260);
      pieces.push(snow ? circle(x, y, 0.6 + rand(12) / 8, stripe, 0.34 + rand(4) / 10) : stroke(`M${x} ${y}l-5 10`, stripe, 0.8, 0.29));
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="260" viewBox="0 0 720 260"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${horizon}"/></linearGradient><radialGradient id="glow"><stop stop-color="${light}" stop-opacity=".45"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient><pattern id="grain" width="13" height="17" patternUnits="userSpaceOnUse"><circle cx="3" cy="4" r=".35" fill="white" opacity=".18"/><circle cx="9" cy="13" r=".4" fill="black" opacity=".21"/></pattern></defs>${pieces.join("")}${rect(0, 0, 720, 260, "url(#grain)")}</svg>`;
}
