/** Small local WebGL scene; parametric meshes, no models or libraries to download. */
const names = ["base", "pants", "fleece", "shell", "vest", "beanie", "gloves", "boots"];
const garmentHeights = {
  base: [1.54, 2.47],
  fleece: [1.51, 2.51],
  shell: [1.5, 2.51],
  vest: [1.57, 2.51],
  pants: [0.38, 1.71],
  beanie: [2.79, 3.14],
  gloves: [1.32, 1.57],
  boots: [0.19, 0.45],
};
const palette = {
  base: "#ebcc96",
  pants: "#424f56",
  fleece: "#dd8e43",
  shell: "#3b8979",
  vest: "#b9614a",
  beanie: "#a04d3e",
  gloves: "#647897",
  boots: "#64564c",
};
const color = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function garmentTint(mesh, paint) {
  if (typeof paint !== "string" || !/^#[0-9a-f]{6}$/i.test(paint) || !palette[mesh.id]) return mesh.tint;
  const brightness = ([r, g, b]) => 0.213 * r + 0.715 * g + 0.072 * b;
  const shade = brightness(mesh.tint) / Math.max(0.1, brightness(color(palette[mesh.id])));
  return color(paint).map((value) => Math.min(1, value * shade) + (shade > 1 ? 0.05 : 0));
}
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map((v) => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));

function loft(data, rings, axis = [0, 1, 0], sides = 32) {
  axis = unit(axis);
  const u = unit(cross(axis, [0, 0, 1])),
    w = unit(cross(u, axis));
  const points = rings.map(([center, rx, rz, fold = 0], row) =>
    Array.from({ length: sides }, (_, i) => {
      const a = (i * 2 * Math.PI) / sides,
        c = Math.cos(a),
        s = Math.sin(a);
      const crease = 1 + fold * (Math.sin(a * 5 + row * 0.65) + 0.5 * Math.cos(a * 9 - row * 0.3));
      return add(center, add(mul(u, rx * c * crease), mul(w, rz * s * crease)));
    }),
  );
  const at = (row, i) => points[Math.max(0, Math.min(points.length - 1, row))][(i + sides) % sides];
  function vertex(row, i) {
    const p = at(row, i),
      toward = unit(cross(sub(at(row + 1, i), at(row - 1, i)), sub(at(row, i + 1), at(row, i - 1))));
    const outward = sub(p, rings[row][0]);
    const n = dot(toward, outward) >= 0 ? toward : mul(toward, -1);
    data.push(...p, ...n);
  }
  for (let r = 0; r < rings.length - 1; r++)
    for (let i = 0; i < sides; i++) {
      vertex(r, i);
      vertex(r + 1, i);
      vertex(r + 1, i + 1);
      vertex(r, i);
      vertex(r + 1, i + 1);
      vertex(r, i + 1);
    }
}

function oval(data, c, r, steps = 16) {
  const rings = Array.from({ length: steps + 1 }, (_, i) => {
    const a = (Math.PI * i) / steps,
      s = Math.max(0.0005, Math.sin(a));
    return [[c[0], c[1] - r[1] * Math.cos(a), c[2]], r[0] * s, r[2] * s];
  });
  loft(data, rings);
}
function tube(data, a, b, r0, r1 = r0, depth = 1) {
  const ax = sub(b, a);
  loft(
    data,
    [
      [a, 0.0005, 0.0005],
      [add(a, mul(ax, 0.013)), r0, r0 * depth],
      [add(a, mul(ax, 0.987)), r1, r1 * depth],
      [b, 0.0005, 0.0005],
    ],
    ax,
    18,
  );
}
function box(data, c, r) {
  for (const [axis, sign] of [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [2, 1],
    [2, -1],
  ]) {
    const a = (axis + 1) % 3,
      b = (axis + 2) % 3;
    for (const [i, j] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const n = [0, 0, 0],
        p = [...c];
      n[axis] = sign;
      p[axis] += r[axis] * sign;
      p[a] += r[a] * i;
      p[b] += r[b] * j;
      data.push(...p, ...n);
    }
  }
}
function model(addMesh) {
  addMesh("body", "#b99577", (d) => {
    oval(d, [0, 2.79, 0.01], [0.225, 0.287, 0.186]);
    oval(d, [0, 2.69, 0.105], [0.155, 0.116, 0.112]);
    oval(d, [0, 2.51, 0], [0.114, 0.14, 0.108]);
    for (const s of [-1, 1]) oval(d, [s * 0.214, 2.765, 0], [0.044, 0.077, 0.052]);
    for (const s of [-1, 1]) {
      tube(d, [s * 0.27, 2.31, 0], [s * 0.484, 1.52, 0.018], 0.082, 0.051);
      oval(d, [s * 0.49, 1.45, 0.018], [0.059, 0.114, 0.046]);
      tube(d, [s * 0.14, 1.56, 0], [s * 0.17, 0.37, 0], 0.116, 0.07);
      oval(d, [s * 0.17, 0.27, 0.079], [0.09, 0.07, 0.15]);
    }
  });
  addMesh("torso", "#b99577", (d) => oval(d, [0, 1.98, 0], [0.29, 0.49, 0.146]));
  addMesh("body", "#5c736d", (d) => {
    oval(d, [0, 0.125, 0.008], [0.65, 0.06, 0.48]);
    oval(d, [0, 0.175, 0.008], [0.58, 0.053, 0.418]);
  });
  addMesh("body", "#314b46", (d) => oval(d, [0, 0.105, 0.008], [0.64, 0.035, 0.47]));
  function jacket(id, scale, depth, hem, longSleeve, c) {
    addMesh(id, c, (d) => {
      loft(d, [
        [[0, hem, 0], 0.23 * scale, 0.123 * scale],
        [[0, hem + 0.04, 0], 0.267 * scale, 0.164 * depth, 0.018],
        [[0, hem + 0.17, 0], 0.254 * scale, 0.174 * depth, 0.025],
        [[0, 2.06, 0], 0.307 * scale, 0.179 * depth, 0.018],
        [[0, 2.24, 0], 0.337 * scale, 0.159 * depth, 0.013],
        [[0, 2.365, 0], 0.315 * scale, 0.143 * depth, 0.011],
        [[0, 2.429, 0], 0.202 * scale, 0.127 * depth],
        [[0, 2.463, 0], 0.13 * scale, 0.112 * depth],
      ]);
      if (longSleeve)
        for (const s of [-1, 1]) {
          const a = [s * 0.26, 2.334, 0],
            b = [s * (id === "base" ? 0.405 : 0.478), id === "base" ? 1.885 : 1.55, 0.017];
          const len = sub(b, a);
          loft(
            d,
            [
              [a, 0.052, 0.055],
              [add(a, mul(len, 0.15)), 0.119 * scale, 0.104 * scale, 0.022],
              [add(a, mul(len, 0.45)), 0.102 * scale, 0.088 * scale, 0.03],
              [add(a, mul(len, 0.83)), 0.081 * scale, 0.071 * scale, 0.021],
              [b, 0.062 * scale, 0.059 * scale],
            ],
            mul(len, -1),
          );
        }
    });
  }
  jacket("base", 1, 1, 1.6, true, palette.base);
  addMesh(
    "base",
    palette.base,
    (d) => {
      for (const sign of [-1, 1]) tube(d, [sign * 0.383, 1.97, 0.01], [sign * 0.477, 1.55, 0.019], 0.078, 0.063, 0.95);
    },
    "long-sleeve",
  );
  jacket("fleece", 1.055, 1.1, 1.59, true, palette.fleece);
  jacket("vest", 1.12, 1.19, 1.57, false, palette.vest);
  jacket("shell", 1.19, 1.29, 1.555, true, palette.shell);
  for (const [id, depth, shade, seam] of [
    ["fleece", 1.1, "#b76632", "#f5b968"],
    ["vest", 1.19, "#8a4233", "#dc9b78"],
    ["shell", 1.29, "#255b53", "#9dbfa7"],
  ]) {
    addMesh(id, shade, (d) => {
      tube(d, [0, 1.66, 0.167 * depth], [0, 2.09, 0.179 * depth], 0.009);
      tube(d, [0, 2.09, 0.179 * depth], [0, 2.43, 0.128 * depth], 0.009);
      for (const s of [-1, 1]) {
        tube(d, [s * 0.062, 1.82, 0.163 * depth], [s * 0.183, 1.97, 0.143 * depth], 0.012);
        if (id === "shell") tube(d, [s * 0.145, 2.3, 0.136 * depth], [s * 0.221, 2.29, 0.121 * depth], 0.009);
      }
      loft(d, [
        [[0, 2.405, 0.005], 0.145, 0.123 * depth],
        [[0, 2.488, 0.005], 0.134, 0.115 * depth],
        [[0, 2.51, 0.001], 0.126, 0.108 * depth],
      ]);
    });
    addMesh(id, seam, (d) => {
      box(d, [0.004, 2.331, 0.148 * depth], [0.01, 0.028, 0.006]);
      tube(d, [-0.05, 2.386, 0.127 * depth], [0.011, 2.407, 0.133 * depth], 0.004);
      if (id === "vest")
        for (const y of [1.75, 1.91, 2.07, 2.225])
          for (const s of [-1, 1]) {
            tube(d, [s * 0.031, y, 0.171 * depth], [s * 0.115, y + 0.007, 0.16 * depth], 0.007);
            tube(d, [s * 0.115, y + 0.007, 0.16 * depth], [s * 0.23, y + 0.02, 0.103 * depth], 0.007);
          }
    });
  }
  addMesh("pants", palette.pants, (d) => {
    loft(d, [
      [[0, 1.35, 0], 0.269, 0.164],
      [[0, 1.51, 0], 0.272, 0.174],
      [[0, 1.71, 0], 0.251, 0.153],
    ]);
    for (const s of [-1, 1]) {
      loft(d, [
        [[s * 0.169, 0.38, 0], 0.083, 0.082],
        [[s * 0.167, 0.44, 0], 0.097, 0.092, 0.04],
        [[s * 0.155, 0.77, 0.018], 0.107, 0.099, 0.026],
        [[s * 0.145, 1.02, 0.006], 0.114, 0.106, 0.025],
        [[s * 0.132, 1.37, 0], 0.137, 0.148, 0.017],
        [[s * 0.115, 1.61, 0], 0.135, 0.15],
      ]);
      tube(d, [s * 0.279, 1.07, 0.021], [s * 0.261, 0.63, 0.02], 0.005);
    }
  });
  addMesh("beanie", palette.beanie, (d) => {
    loft(d, [
      [[0, 2.793, 0], 0.228, 0.194],
      [[0, 2.897, -0.007], 0.237, 0.195, 0.014],
      [[0, 3.012, -0.012], 0.195, 0.171, 0.04],
      [[0, 3.089, -0.015], 0.133, 0.11, 0.033],
      [[0, 3.127, -0.017], 0.04, 0.036],
      [[0, 3.132, -0.017], 0.001, 0.001],
    ]);
  });
  addMesh("beanie", "#753d38", (d) => {
    loft(d, [
      [[0, 2.825, 0], 0.232, 0.197],
      [[0, 2.902, -0.007], 0.244, 0.203, 0.013],
      [[0, 2.924, -0.007], 0.238, 0.197],
    ]);
    box(d, [0.079, 2.878, 0.191], [0.025, 0.022, 0.008]);
  });
  addMesh("gloves", palette.gloves, (d) => {
    for (const s of [-1, 1]) {
      oval(d, [s * 0.492, 1.447, 0.019], [0.075, 0.119, 0.058]);
      oval(d, [s * 0.447, 1.455, 0.034], [0.04, 0.063, 0.036]);
      tube(d, [s * 0.48, 1.512, 0.011], [s * 0.474, 1.566, 0.006], 0.078, 0.072);
    }
  });
  addMesh("boots", palette.boots, (d) => {
    for (const s of [-1, 1]) {
      oval(d, [s * 0.17, 0.291, 0.082], [0.102, 0.096, 0.174]);
      tube(d, [s * 0.171, 0.272, 0.002], [s * 0.17, 0.441, 0.002], 0.101, 0.089);
    }
  });
  addMesh("boots", "#393d3a", (d) => {
    for (const s of [-1, 1]) {
      oval(d, [s * 0.17, 0.231, 0.076], [0.108, 0.045, 0.179]);
      for (const y of [0.335, 0.366, 0.396]) tube(d, [s * 0.17 - 0.04, y, 0.09], [s * 0.17 + 0.04, y, 0.09], 0.005);
    }
  });
}

/** The exact mesh picking pass makes tapping cuffs, hats, and outerwear predictable. */
export function mountOutfitScene(canvas, onGarment) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power", preserveDrawingBuffer: false });
  if (!gl) return null;
  function shader(kind, source) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("Could not render the outfit");
    return shader;
  }
  const vs = shader(
    gl.VERTEX_SHADER,
    `
    attribute vec3 p,n; uniform vec2 size, angles; varying vec3 normal, local; 
    void main(){
      float a=angles.x, b=angles.y;
      mat3 turn=mat3(cos(a),0.,-sin(a),0.,1.,0.,sin(a),0.,cos(a));
      mat3 tilt=mat3(1.,0.,0.,0.,cos(b),sin(b),0.,-sin(b),cos(b));
      vec3 world=tilt*turn*(p-vec3(0.,1.62,0.));
      gl_Position=vec4(world.xy*size,-world.z*.22,1.);
      normal=tilt*turn*n; local=p;
    }`,
  );
  const fs = shader(
    gl.FRAGMENT_SHADER,
    `
    precision mediump float; uniform vec3 tint, accentTint; uniform float picking, ghost, textured, fabricPattern;
    varying vec3 normal,local; uniform vec2 patternY;
    void main(){
      if(picking>.5){ gl_FragColor=vec4(tint,1.); return; }
      vec3 N=normalize(normal);
      float key=max(dot(N,normalize(vec3(-.45,.68,1.))),0.);
      float fill=max(dot(N,normalize(vec3(.75,.14,.58))),0.);
      float rim=pow(1.-abs(N.z),2.);
      float fiber=sin(local.y*362.+sin(local.x*205.))*.014*textured;
      float height=(local.y-patternY.x)/max(.02,patternY.y-patternY.x);
      float band=0.;
      if(fabricPattern>.5 && fabricPattern<1.5)band=step(.59,height)*(1.-step(.68,height));
      if(fabricPattern>1.5 && fabricPattern<2.5)band=step(.54,fract(height*7.));
      if(fabricPattern>2.5)band=step(.63,height);
      vec3 lit=mix(tint,accentTint,band)*(.62+key*.32+fill*.12+fiber)+vec3(.09,.102,.092)*rim;
      gl_FragColor=vec4(lit,1.-ghost*.51);
    }`,
  );
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const pos = gl.getAttribLocation(program, "p"),
    norm = gl.getAttribLocation(program, "n"),
    uni = {};
  for (const key of ["size", "angles", "tint", "accentTint", "fabricPattern", "patternY", "picking", "ghost", "textured"])
    uni[key] = gl.getUniformLocation(program, key);
  gl.enableVertexAttribArray(pos);
  gl.enableVertexAttribArray(norm);
  const meshes = [];
  model((id, hex, fill, variant) => {
    const data = [];
    fill(data);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    meshes.push({ id, buffer, count: data.length / 6, tint: color(hex), variant });
  });
  let states = {},
    paints = {},
    recipes = {},
    angle = 0.32,
    tilt = 0.1,
    pointer;
  function draw(picking = false) {
    if (gl.isContextLost()) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1),
      w = Math.round(canvas.clientWidth * dpr),
      h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(uni.size, (0.58 * h) / w, 0.58);
    gl.uniform2f(uni.angles, angle, tilt);
    gl.uniform1f(uni.picking, +picking);
    if (picking) {
      gl.disable(gl.BLEND);
      gl.disable(gl.DITHER);
    } else {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DITHER);
    }
    const torsoCovered = ["base", "fleece", "vest", "shell"].some((id) => states[id] && states[id] !== "removed");
    const visible = meshes.filter(
      ({ id, variant }) => (id === "body" || (id === "torso" && !torsoCovered) || states[id]) && (!variant || recipes[id]?.cut === variant),
    );
    for (const mesh of visible) {
      const state = states[mesh.id],
        index = names.indexOf(mesh.id) + 1;
      const tint = garmentTint(mesh, paints[mesh.id]);
      const item = state === "removed" ? tint.map((v) => v * 0.49 + 0.26) : tint;
      gl.uniform3fv(uni.tint, picking ? [index / 255, 0, 0] : item);
      const recipe = recipes[mesh.id];
      const accent = garmentTint(mesh, recipe?.accentColor ?? "#e9dcc3");
      gl.uniform3fv(uni.accentTint, state === "removed" ? accent.map((v) => v * 0.49 + 0.26) : accent);
      const variantPattern = { stripe: 1, stripes: 2, "two-tone": 3 }[recipe?.pattern] ?? 0;
      gl.uniform1f(uni.fabricPattern, palette[mesh.id] ? variantPattern : 0);
      gl.uniform2fv(uni.patternY, garmentHeights[mesh.id] ?? [0, 1]);
      gl.uniform1f(uni.ghost, +(!picking && state === "removed"));
      gl.uniform1f(uni.textured, mesh.id !== "body" ? 1 : 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
      gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(norm, 3, gl.FLOAT, false, 24, 12);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }
  }
  const start = (e) => {
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, moved: false };
    canvas.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    if (!pointer || pointer.id !== e.pointerId) return;
    if (Math.abs(e.clientX - pointer.startX) > 5 || pointer.moved) {
      pointer.moved = true;
      angle += (e.clientX - pointer.x) * 0.012;
      tilt = Math.max(-0.2, Math.min(0.3, tilt + (e.clientY - pointer.y) * 0.003));
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      draw();
    }
  };
  const finish = (e) => {
    if (!pointer || pointer.id !== e.pointerId) return;
    if (!pointer.moved) {
      const box = canvas.getBoundingClientRect();
      draw(true);
      const pixel = new Uint8Array(4);
      const x = Math.floor(((e.clientX - box.left) * canvas.width) / box.width),
        y = canvas.height - 1 - Math.floor(((e.clientY - box.top) * canvas.height) / box.height);
      if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const hit = names[pixel[0] - 1];
      if (hit) onGarment(hit);
      draw();
    }
    pointer = undefined;
  };
  const cancel = () => {
    pointer = undefined;
  };
  const key = (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      angle += e.key === "ArrowLeft" ? -0.22 : 0.22;
      draw();
    }
  };
  const listeners = [
    ["pointerdown", start],
    ["pointermove", move],
    ["pointerup", finish],
    ["pointercancel", cancel],
    ["keydown", key],
  ];
  for (const [type, handler] of listeners) canvas.addEventListener(type, handler);
  return {
    update(next, colors = {}, designs = {}) {
      states = { ...next };
      paints = { ...colors };
      recipes = { ...designs };
      draw();
    },
    draw() {
      draw();
    },
    destroy() {
      for (const [type, handler] of listeners) canvas.removeEventListener(type, handler);
      for (const mesh of meshes) gl.deleteBuffer(mesh.buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}
