/** Private by default, including the alternate names Plat generates for each operation. */
import { describe, expect, it, vi } from "vitest";
import { WeatherApi } from "../api/WeatherApi.js";
import { isPublicPath, requireLoopbackUnlessPublic } from "./route-access.js";

const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
const kebab = (name: string) => snake(name).replaceAll("_", "-");
const aliases = (name: string) => [name, snake(name), kebab(name)].map((path) => "/" + path);
function visit(path: string, headers: { host?: string; "sec-fetch-site"?: string }) {
  const json = vi.fn(),
    next = vi.fn(),
    status = vi.fn(() => ({ json })),
    setHeader = vi.fn();
  requireLoopbackUnlessPublic({ path, headers }, { status, setHeader }, next);
  return { allowed: next.mock.calls.length === 1, status: status.mock.calls.flat()[0] };
}

describe("route access", () => {
  it("classifies every Plat operation the same way under all of its names", () => {
    const open = Object.getOwnPropertyNames(WeatherApi.prototype)
      .filter((name) => name !== "constructor" && isPublicPath("/" + name))
      .sort();
    expect(open).toEqual([
      "findAddress",
      "findStation",
      "getAlertDay",
      "getEnvironmentDay",
      "getExtendedLead",
      "getQuakeDay",
      "getServiceStatus",
      "getStormDay",
      "getSurfaceDay",
      "nearbyWeatherSources",
      "previewRegion",
      "resolvePoint",
      "searchPlaces",
      "weatherDay",
    ]);
    for (const name of Object.getOwnPropertyNames(WeatherApi.prototype))
      for (const path of aliases(name)) expect(isPublicPath(path), path).toBe(open.includes(name));
  });

  it("keeps archive aliases and unknown routes on loopback", () => {
    for (const path of [
      ...aliases("getSavedForecast"),
      ...aliases("getWebcamDay"),
      "/webcamImage/x",
      "/homeLayout",
      "/saveHomeLayout",
      "/notYetWritten",
      "//getServiceStatus",
      "/get%53avedForecast",
      "/GETSAVEDFORECAST/",
      "/platCallResult",
    ]) {
      expect(visit(path, { host: "evil.example" }), path).toEqual({ allowed: false, status: 403 });
      expect(visit(path, { host: "localhost:3000", "sec-fetch-site": "cross-site" }).allowed, path).toBe(false);
      expect(visit(path, {}).allowed, path).toBe(false);
      expect(visit(path, { host: "127.0.0.1:3000" }).allowed, path).toBe(true);
    }
  });

  it("serves pages, weather lookups and self-authenticating agent routes through a proxy", () => {
    for (const path of [
      "/",
      "/explore.html",
      "/ask.html",
      "/homeForecast",
      "/homeWeatherAnniversaries",
      "/report-art/icons.svg",
      "/weatherDay",
      "/search_places",
      "/mcp",
      "/docs/",
    ])
      expect(visit(path, { host: "weather.example" }).allowed, path).toBe(true);
  });
});
