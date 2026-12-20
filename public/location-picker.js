const methods = [
  { id: "city", label: "City", field: "City name", placeholder: "City, region or country", route: "searchPlaces", param: "name" },
  {
    id: "address",
    label: "Address",
    field: "Street address",
    placeholder: "Street, city, state or country",
    route: "findAddress",
    param: "address",
  },
  {
    id: "station",
    label: "Station",
    field: "Weather station ID",
    placeholder: "Airport or weather station ID",
    route: "findStation",
    param: "code",
  },
  { id: "coordinates", label: "Coordinates" },
  { id: "map", label: "Map pin" },
];
const make = (tag, content, className) => {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
};
const button = (text, className) => {
  const node = make("button", text, className);
  node.type = "button";
  return node;
};
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const coord = (value, range) => {
  if (typeof value === "number") return Number.isFinite(value) && Math.abs(value) <= range ? value : null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  return coord(Number(value), range);
};
const usablePlace = (place) =>
  place &&
  typeof place.latitude === "number" &&
  typeof place.longitude === "number" &&
  coord(place.latitude, 90) !== null &&
  coord(place.longitude, 180) !== null &&
  typeof place.name === "string" &&
  typeof place.region === "string" &&
  typeof place.timezone === "string";

async function requestPlace(method, params, signal) {
  const response = await fetch("./" + method + "?" + new URLSearchParams(params), {
    headers: { Accept: "application/json" },
    signal,
    cache: "no-store",
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error("Lookup unavailable. Try again or choose another method.");
  const value = await response.json();
  return (Array.isArray(value) ? value : [value]).filter(usablePlace).slice(0, 15);
}

export function createLocationPicker({ onSelect, getLocation = () => null } = {}) {
  const dialog = make("dialog", null, "location-picker");
  dialog.setAttribute("aria-labelledby", "location-picker-title");
  const heading = make("header", null, "location-picker-head");
  const title = make("h2", "Choose location");
  title.id = "location-picker-title";
  const close = button("×", "secondary location-close");
  close.setAttribute("aria-label", "Close location picker");
  close.addEventListener("click", () => dialog.close());
  heading.append(title, close);
  const switches = make("div", null, "location-methods");
  switches.setAttribute("role", "group");
  switches.setAttribute("aria-label", "Location method");
  const panel = make("div", null, "location-panel");
  const status = make("p", null, "location-status");
  status.setAttribute("role", "status");
  const results = make("div", null, "location-results");
  dialog.append(heading, switches, panel, status, results);
  document.body.append(dialog);

  let pending, trigger, draftPin, activeMap;
  const cancelRequest = () => {
    pending?.abort();
    pending = null;
  };
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    cancelRequest();
    activeMap?.dispose();
    activeMap = null;
    if (trigger instanceof HTMLElement) trigger.focus();
  });
  function select(place) {
    dialog.close();
    onSelect?.(place);
  }
  async function search(route, params, empty, disabled, coords) {
    cancelRequest();
    const request = new AbortController();
    pending = request;
    results.replaceChildren();
    status.textContent = "Looking up location…";
    disabled.disabled = true;
    try {
      const matches = await requestPlace(route, params, request.signal);
      if (pending !== request || !dialog.open) return;
      if (coords && matches[0]) {
        select({ ...matches[0], ...coords });
        return;
      }
      status.textContent = matches.length ? matches.length + (matches.length === 1 ? " match" : " matches") : empty;
      for (const place of matches) {
        const item = button(null, "location-result");
        item.append(make("strong", place.name), make("span", place.region || place.latitude + ", " + place.longitude));
        item.addEventListener("click", () => select(place));
        results.append(item);
      }
    } catch (error) {
      if (!request.signal.aborted) status.textContent = error instanceof Error ? error.message : "Lookup unavailable.";
    } finally {
      disabled.disabled = false;
    }
  }

  const methodButtons = methods.map((method) => {
    const item = button(method.label, "secondary");
    item.addEventListener("click", () => render(method));
    switches.append(item);
    return item;
  });

  function render(method) {
    cancelRequest();
    activeMap?.dispose();
    activeMap = null;
    methodButtons.forEach((item, i) => item.setAttribute("aria-pressed", String(methods[i] === method)));
    panel.replaceChildren();
    results.replaceChildren();
    status.textContent = "";
    const current = getLocation();
    if (method.id === "map") {
      draftPin ??= usablePlace(current) ? { latitude: current.latitude, longitude: current.longitude } : null;
      activeMap = mapPicker(
        panel,
        draftPin,
        (point) => {
          draftPin = point;
          cancelRequest();
          status.textContent = "";
        },
        (point, use) => {
          void search("resolvePoint", point, "Could not resolve this pin. Try entering coordinates.", use, point);
        },
      );
      return;
    }
    const form = make("form", null, "location-form");
    const submit = button(method.route ? "Search" : "Use coordinates");
    submit.type = "submit";
    if (method.id === "coordinates") {
      const latitude = field("Latitude", current?.latitude, "-90 to 90"),
        longitude = field("Longitude", current?.longitude, "-180 to 180");
      const fields = make("div", null, "location-coordinates");
      fields.append(latitude.group, longitude.group);
      form.append(fields, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const lat = coord(latitude.input.value, 90),
          lon = coord(longitude.input.value, 180);
        if (lat === null || lon === null) {
          status.textContent = "Enter latitude from −90 to 90 and longitude from −180 to 180.";
          (lat === null ? latitude.input : longitude.input).focus();
          return;
        }
        const point = { latitude: lat, longitude: lon };
        void search("resolvePoint", point, "Could not find a timezone for those coordinates.", submit, point);
      });
    } else {
      const query = field(method.field, "", method.placeholder, false);
      query.input.minLength = 2;
      query.input.maxLength = method.id === "address" ? 180 : method.id === "station" ? 48 : 100;
      form.append(query.group, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const value = query.input.value.trim();
        if (value.length < 2) {
          status.textContent = "Enter at least two characters.";
          return;
        }
        void search(method.route, { [method.param]: value }, "No matching " + method.label.toLowerCase() + ".", submit);
      });
    }
    panel.append(form);
  }
  return {
    open(method = "city") {
      if (dialog.open) return;
      if (typeof method !== "string") method = "city";
      trigger = document.activeElement;
      draftPin = null;
      render(methods.find((item) => item.id === method) ?? methods[0]);
      dialog.showModal();
      (panel.querySelector("input,canvas") ?? close).focus();
    },
  };
}

function field(label, initial, placeholder, decimal = true) {
  const group = make("label", label, "location-field");
  const input = make("input");
  input.value = initial ?? "";
  input.placeholder = placeholder;
  input.required = true;
  input.autocomplete = "off";
  if (decimal) input.inputMode = "decimal";
  group.append(input);
  return { group, input };
}

// Deliberately schematic. No tiles, trackers or third-party requests.
const outlines = [
  [
    [-168, 65],
    [-160, 59],
    [-151, 59],
    [-143, 59],
    [-137, 57],
    [-131, 54],
    [-126, 49],
    [-124, 44],
    [-124, 40],
    [-119, 34],
    [-114, 32],
    [-109, 23],
    [-105, 21],
    [-101, 18],
    [-97, 17],
    [-90, 19],
    [-89, 22],
    [-87, 21],
    [-88, 16],
    [-84, 15],
    [-81, 9],
    [-77, 8],
    [-83, 9],
    [-87, 12],
    [-93, 16],
    [-98, 19],
    [-98, 25],
    [-94, 29],
    [-90, 29],
    [-85, 30],
    [-82, 25],
    [-80, 25],
    [-81, 31],
    [-77, 35],
    [-74, 40],
    [-69, 44],
    [-64, 45],
    [-60, 48],
    [-57, 53],
    [-63, 59],
    [-67, 61],
    [-75, 60],
    [-80, 55],
    [-87, 57],
    [-94, 59],
    [-96, 64],
    [-86, 66],
    [-77, 72],
    [-85, 73],
    [-101, 72],
    [-117, 71],
    [-130, 70],
    [-141, 70],
    [-154, 71],
    [-165, 68],
  ],
  [
    [-75, 60],
    [-62, 61],
    [-49, 60],
    [-43, 61],
    [-39, 65],
    [-30, 70],
    [-22, 71],
    [-19, 77],
    [-24, 82],
    [-42, 83],
    [-58, 80],
    [-69, 79],
    [-73, 76],
    [-65, 72],
    [-55, 67],
  ],
  [
    [-79, 9],
    [-73, 12],
    [-68, 11],
    [-62, 10],
    [-57, 7],
    [-51, 3],
    [-49, 0],
    [-43, -1],
    [-36, -5],
    [-35, -8],
    [-39, -15],
    [-40, -20],
    [-47, -25],
    [-51, -30],
    [-53, -34],
    [-57, -37],
    [-62, -39],
    [-62, -44],
    [-68, -48],
    [-66, -54],
    [-73, -54],
    [-75, -48],
    [-75, -40],
    [-72, -36],
    [-72, -30],
    [-71, -21],
    [-75, -15],
    [-80, -7],
    [-81, -4],
    [-79, 1],
    [-77, 5],
  ],
  [
    [-9, 36],
    [-6, 43],
    [-2, 43],
    [0, 46],
    [-4, 48],
    [1, 51],
    [5, 52],
    [9, 54],
    [11, 57],
    [7, 58],
    [5, 62],
    [9, 66],
    [16, 69],
    [26, 71],
    [34, 70],
    [42, 68],
    [49, 68],
    [57, 69],
    [64, 69],
    [69, 72],
    [82, 73],
    [94, 75],
    [109, 74],
    [122, 73],
    [137, 73],
    [149, 72],
    [160, 70],
    [173, 69],
    [180, 67],
    [178, 63],
    [171, 61],
    [164, 59],
    [164, 54],
    [161, 53],
    [156, 55],
    [154, 58],
    [150, 59],
    [141, 56],
    [137, 52],
    [139, 49],
    [134, 46],
    [130, 42],
    [127, 38],
    [130, 34],
    [126, 35],
    [123, 39],
    [120, 37],
    [122, 31],
    [121, 29],
    [119, 24],
    [114, 22],
    [109, 20],
    [106, 21],
    [106, 16],
    [109, 11],
    [105, 9],
    [101, 12],
    [100, 8],
    [103, 2],
    [101, 2],
    [98, 7],
    [98, 14],
    [94, 17],
    [91, 22],
    [88, 23],
    [86, 20],
    [81, 15],
    [79, 9],
    [76, 8],
    [74, 15],
    [72, 20],
    [69, 23],
    [67, 25],
    [61, 25],
    [57, 26],
    [55, 26],
    [56, 25],
    [60, 23],
    [57, 19],
    [52, 16],
    [44, 12],
    [42, 16],
    [39, 21],
    [36, 26],
    [35, 29],
    [35, 33],
    [33, 36],
    [28, 36],
    [25, 35],
    [24, 39],
    [22, 40],
    [21, 38],
    [23, 38],
    [22, 36],
    [18, 39],
    [17, 42],
    [13, 45],
    [13, 42],
    [16, 40],
    [16, 38],
    [13, 39],
    [10, 44],
    [6, 43],
    [3, 43],
    [1, 41],
    [-1, 37],
    [-5, 36],
  ],
  [
    [-5, 35],
    [1, 36],
    [10, 37],
    [12, 34],
    [12, 32],
    [19, 31],
    [24, 32],
    [29, 31],
    [33, 31],
    [34, 28],
    [37, 22],
    [39, 16],
    [43, 11],
    [52, 12],
    [50, 7],
    [45, 2],
    [41, -3],
    [39, -8],
    [40, -13],
    [36, -18],
    [35, -24],
    [31, -30],
    [27, -34],
    [21, -35],
    [18, -33],
    [16, -29],
    [14, -23],
    [12, -18],
    [13, -13],
    [10, -8],
    [9, -2],
    [8, 4],
    [3, 6],
    [-2, 5],
    [-8, 5],
    [-12, 8],
    [-16, 11],
    [-17, 15],
    [-16, 21],
    [-13, 27],
    [-10, 30],
  ],
  [
    [112, -22],
    [114, -26],
    [114, -33],
    [118, -35],
    [124, -34],
    [130, -32],
    [135, -35],
    [139, -36],
    [144, -39],
    [149, -38],
    [151, -34],
    [153, -30],
    [153, -26],
    [149, -21],
    [146, -18],
    [145, -15],
    [143, -12],
    [142, -10],
    [139, -16],
    [137, -17],
    [135, -15],
    [136, -12],
    [132, -12],
    [129, -15],
    [124, -15],
    [121, -18],
    [116, -20],
  ],
  [
    [-8, 50],
    [-5, 50],
    [-2, 50],
    [1, 52],
    [0, 54],
    [-2, 56],
    [-2, 58],
    [-5, 58],
    [-6, 56],
    [-4, 54],
    [-4, 52],
  ],
  [
    [-11, 52],
    [-10, 54],
    [-8, 55],
    [-6, 54],
    [-6, 52],
  ],
  [
    [-24, 65],
    [-20, 66],
    [-15, 66],
    [-14, 65],
    [-17, 63],
    [-22, 63],
  ],
  [
    [135, 34],
    [137, 36],
    [139, 35],
    [142, 39],
    [141, 43],
    [145, 44],
    [143, 41],
    [140, 37],
    [137, 34],
  ],
  [
    [47, -13],
    [50, -16],
    [49, -20],
    [45, -25],
    [43, -24],
    [43, -21],
    [45, -16],
  ],
  [
    [172, -35],
    [177, -37],
    [179, -39],
    [175, -41],
    [174, -40],
    [176, -39],
  ],
  [
    [167, -46],
    [168, -44],
    [173, -41],
    [174, -42],
    [172, -45],
    [169, -47],
  ],
  [
    [95, 6],
    [100, 3],
    [106, -5],
    [105, -6],
    [101, -4],
    [98, 0],
  ],
  [
    [109, 7],
    [116, 7],
    [119, 1],
    [117, -4],
    [112, -3],
    [109, 1],
  ],
  [
    [131, -1],
    [138, -2],
    [143, -3],
    [150, -6],
    [151, -10],
    [145, -8],
    [142, -9],
    [138, -6],
    [133, -4],
  ],
  [
    [-180, 67],
    [-174, 67],
    [-169, 65],
    [-170, 62],
    [-176, 63],
    [-180, 64],
  ],
  [
    [-180, -72],
    [-148, -75],
    [-115, -73],
    [-89, -70],
    [-68, -64],
    [-60, -65],
    [-64, -72],
    [-40, -78],
    [-15, -74],
    [15, -70],
    [45, -68],
    [73, -69],
    [100, -67],
    [134, -68],
    [160, -72],
    [180, -76],
    [180, -90],
    [-180, -90],
  ],
];
const cities = [
  [-0.13, 51.51, "London"],
  [2.35, 48.86, "Paris"],
  [-74, 40.71, "New York"],
  [-122.42, 37.77, "San Francisco"],
  [-122.33, 47.61, "Seattle"],
  [-118.24, 34.05, "Los Angeles"],
  [-87.63, 41.88, "Chicago"],
  [-104.99, 39.74, "Denver"],
  [-95.37, 29.76, "Houston"],
  [-123.12, 49.28, "Vancouver"],
  [-79.38, 43.65, "Toronto"],
  [-99.13, 19.43, "Mexico City"],
  [-46.63, -23.55, "São Paulo"],
  [-77.04, -12.05, "Lima"],
  [18.42, -33.92, "Cape Town"],
  [31.24, 30.04, "Cairo"],
  [3.38, 6.52, "Lagos"],
  [37.62, 55.75, "Moscow"],
  [77.21, 28.61, "Delhi"],
  [116.4, 39.9, "Beijing"],
  [139.69, 35.69, "Tokyo"],
  [103.82, 1.35, "Singapore"],
  [151.21, -33.87, "Sydney"],
  [174.76, -36.85, "Auckland"],
];

function mapPicker(panel, initial, onMove, onUse) {
  const map = make("canvas", null, "location-map");
  map.width = 800;
  map.height = 400;
  map.tabIndex = 0;
  map.setAttribute("aria-label", "Map pin. Click or use arrow keys to move it. Press Enter to use the pin.");
  const zoomRow = make("div", null, "location-map-zoom");
  const controls = make("div");
  const minus = button("−", "secondary");
  minus.setAttribute("aria-label", "Zoom out");
  const plus = button("+", "secondary");
  plus.setAttribute("aria-label", "Zoom in");
  controls.append(minus, plus);
  zoomRow.append(make("span", "Tap or use arrow keys. Schematic map."), controls);
  const finish = make("div", null, "location-map-finish");
  const readout = make("output");
  readout.setAttribute("aria-label", "Pin coordinates");
  const use = button("Use pin");
  finish.append(readout, use);
  panel.append(map, zoomRow, finish);

  let pin = initial ? { ...initial } : null,
    center = { latitude: 0, longitude: 0 },
    scale = 1;
  const dimensions = () => ({ lat: 180 / scale, lon: 360 / scale });
  const resize = new ResizeObserver(() => {
    const size = map.getBoundingClientRect();
    if (!size.width) return;
    map.width = Math.round(size.width * (window.devicePixelRatio || 1));
    map.height = Math.max(1, Math.round(map.width / 2));
    draw();
  });
  resize.observe(map);
  const updateCenter = () => {
    const { lat, lon } = dimensions();
    const reference = pin ?? center;
    center = {
      latitude: clamp(reference.latitude, -90 + lat / 2, 90 - lat / 2),
      longitude: clamp(reference.longitude, -180 + lon / 2, 180 - lon / 2),
    };
  };
  const project = (lon, lat) => {
    const span = dimensions();
    return [((lon - center.longitude) / span.lon + 0.5) * map.width, ((center.latitude - lat) / span.lat + 0.5) * map.height];
  };
  function draw() {
    const ctx = map.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.fillStyle = "#e3edf0";
    ctx.fillRect(0, 0, map.width, map.height);
    ctx.fillStyle = "#bbd2c2";
    ctx.strokeStyle = "#799d8b";
    ctx.lineWidth = dpr;
    for (const outline of outlines) {
      ctx.beginPath();
      outline.forEach(([lon, lat], i) => ctx[i ? "lineTo" : "moveTo"](...project(lon, lat)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    const step = scale < 3 ? 30 : scale < 12 ? 10 : scale < 50 ? 2 : 0.5;
    ctx.lineWidth = dpr * 0.55;
    ctx.strokeStyle = "#53767155";
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += step) {
      ctx.moveTo(...project(lon, -90));
      ctx.lineTo(...project(lon, 90));
    }
    for (let lat = -90; lat <= 90; lat += step) {
      ctx.moveTo(...project(-180, lat));
      ctx.lineTo(...project(180, lat));
    }
    ctx.stroke();
    if (scale >= 2) {
      ctx.font = 10 * dpr + "px system-ui";
      ctx.fillStyle = "#264b3d";
      for (const [lon, lat, name] of cities) {
        const [x, y] = project(lon, lat);
        if (x < 2 || y < 4 || x >= map.width || y >= map.height) continue;
        ctx.beginPath();
        ctx.arc(x, y, dpr * 2, 0, 2 * Math.PI);
        ctx.fill();
        if (scale >= 3 || ["London", "New York", "Cairo", "Beijing", "Lima", "Sydney"].includes(name)) {
          ctx.strokeStyle = "#edf4e8";
          ctx.lineWidth = 2.4 * dpr;
          ctx.strokeText(name, x + 4 * dpr, y - 4 * dpr);
          ctx.fillText(name, x + 4 * dpr, y - 4 * dpr);
        }
      }
    }
    use.disabled = !pin;
    readout.value = pin ? pin.latitude.toFixed(5) + ", " + pin.longitude.toFixed(5) : "Choose a point on the map";
    minus.disabled = scale === 1;
    plus.disabled = scale === 128;
    if (!pin) return;
    const [x, y] = project(pin.longitude, pin.latitude);
    ctx.fillStyle = "#a54e22";
    ctx.strokeStyle = "#fffefa";
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 19 * dpr, y - 15 * dpr, x - 5 * dpr, y - 26 * dpr, x, y - 22 * dpr);
    ctx.bezierCurveTo(x + 5 * dpr, y - 26 * dpr, x + 19 * dpr, y - 15 * dpr, x, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fffefa";
    ctx.beginPath();
    ctx.arc(x, y - 14 * dpr, 3 * dpr, 0, 2 * Math.PI);
    ctx.fill();
  }
  function place(latitude, longitude, recenter) {
    pin = { latitude: Number(clamp(latitude, -90, 90).toFixed(5)), longitude: Number(clamp(longitude, -180, 180).toFixed(5)) };
    if (recenter) updateCenter();
    onMove(pin);
    draw();
  }
  map.addEventListener("click", (event) => {
    const rect = map.getBoundingClientRect(),
      span = dimensions();
    place(
      center.latitude - ((event.clientY - rect.top) / rect.height - 0.5) * span.lat,
      center.longitude + ((event.clientX - rect.left) / rect.width - 0.5) * span.lon,
      false,
    );
  });
  map.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      use.click();
      return;
    }
    const lat = { ArrowUp: 1, ArrowDown: -1 }[event.key] ?? 0,
      lon = { ArrowRight: 1, ArrowLeft: -1 }[event.key] ?? 0;
    if (!(lat || lon)) return;
    event.preventDefault();
    const step = (event.shiftKey ? 0.2 : 2) / scale;
    const reference = pin ?? center;
    place(reference.latitude + lat * step, reference.longitude + lon * step, true);
  });
  function zoom(factor) {
    scale = clamp(scale * factor, 1, 128);
    updateCenter();
    draw();
  }
  minus.addEventListener("click", () => zoom(0.5));
  plus.addEventListener("click", () => zoom(2));
  use.addEventListener("click", () => { if (pin) onUse({ ...pin }, use); });
  draw();
  return { dispose: () => resize.disconnect() };
}
