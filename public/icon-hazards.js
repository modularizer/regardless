/** Explicit hazard marks. These are glyphs, not detection or a weather alert feed. */
const ns = "http://www.w3.org/2000/svg";
export const hazardLabels = {
  tornado: "Tornado",
  flood: "Flood",
  flashFlood: "Flash flood",
  extremeWind: "Damaging wind",
  winterStorm: "Winter storm",
  tropicalCyclone: "Tropical cyclone",
  wildfire: "Wildfire",
  smoke: "Smoke",
  dust: "Blowing dust",
};
function tag(type, attrs) {
  const item = document.createElementNS(ns, type);
  for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value));
  return item;
}
export function hazardGlyph(hazard, palette, small) {
  if (!Object.hasOwn(hazardLabels, hazard ?? "")) return null;
  const g = tag("g", {
    transform: small ? "translate(29 28) scale(.41)" : "",
    fill: "none",
    stroke: palette.ink,
    "stroke-width": "1.8",
    "data-hazard": hazard,
  });
  g.append(tag("path", { d: "M24 2 45 14v21L24 46 3 35V14Z", fill: "#fffaf3", stroke: palette.hazard, "stroke-width": "1.8" }));
  const draw = (d, attrs = {}) => g.append(tag("path", { d, ...attrs }));
  switch (hazard) {
    case "tornado":
      draw("M9 13c7-3 21-3 30 0M12 17c7-2 17-2 24 0M16 21c5-2 12-2 16 0M18 25c6-2 10 0 9 2-1 2-6 2-5 4s4 2 3 4l-3 3", {
        stroke: palette.hazard,
        "stroke-width": "2.4",
      });
      draw("M12 31h4m16-1h4m-25 5h6m14 1h6", { opacity: ".55" });
      break;
    case "flood":
    case "flashFlood":
      draw("M11 21 23 12l11 9m-19-2v10m15-9v10m-10 0v-6h5v6");
      draw("M8 32c4-4 7-4 11 0s7 4 11 0 7-4 11 0M10 37q5-4 9 0t9 0 9 0", { stroke: palette.water, "stroke-width": "2.25" });
      if (hazard === "flashFlood")
        draw("M37 12l-5 8h4l-2 7 7-10h-4l2-5Z", { fill: "#ffd17b", stroke: palette.hazard, "stroke-width": "1" });
      break;
    case "extremeWind":
      draw("M10 19h20c5 0 6-7 1-7m-20 13h23c6 0 7-7 2-8m-22 14h15c4 0 5 5 1 6", { stroke: palette.wind, "stroke-width": "2.8" });
      break;
    case "winterStorm":
      draw(
        "M24 10v28M12 17l24 14m-24 0 24-14M24 15l-5-4m5 4 5-4m-5 22-5 4m5-4 5 4m-12-17-1-6m1 6-6 2m20 6 1 6m-1-6 6-2m-20 2-6-2m6 2-1 6m15-14 6 2m-6-2 1-6",
        { stroke: palette.water },
      );
      break;
    case "tropicalCyclone":
      draw("M37 12c-18-4-27 6-22 16 3 6 13 8 18 1 4-7-3-14-9-10-2 1-3 4-1 6m-12 11c16 6 28-3 25-13", {
        stroke: palette.hazard,
        "stroke-width": "2.4",
      });
      break;
    case "wildfire":
      draw("M23 10c2 7 11 9 11 18 0 7-5 10-10 10s-10-4-10-10c0-4 2-6 5-9 0 4 1 5 3 6 2-4 2-9 1-15Z", {
        fill: "#f4a34e",
        stroke: palette.hazard,
      });
      draw("M23 29c-3 2-3 5-1 7 2 2 5 0 5-2 0-2-2-4-4-5Z", { fill: "#fff3aa", stroke: "none" });
      break;
    case "smoke":
      draw("M12 36h24M18 31c-7-5 7-8 0-13-3-3-2-5 1-8m8 21c-9-4 8-8 1-12-3-2-1-5 2-7", { stroke: palette.ink, "stroke-width": "2.15" });
      break;
    case "dust":
      draw("M10 22h24c4 0 5-4 2-6m-22 13h20m-17 6h13", { stroke: "#905c37", "stroke-width": "2.3" });
      for (const [cx, cy] of [
        [11, 15],
        [19, 16],
        [26, 12],
        [37, 33],
        [11, 33],
      ])
        g.append(tag("circle", { cx, cy, r: 1.4, fill: "#905c37", stroke: "none" }));
      break;
  }
  return g;
}
