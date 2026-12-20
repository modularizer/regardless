/**
 * Loopback-only by default. A route is reachable through another host only if it is named here, so a
 * forgotten entry fails closed. Checking the Host header also stops DNS-rebinding pages.
 */
import { appPagePath } from "../../public/weather-path.js";
import { staticFiles, staticRoute } from "./static-files.js";

/** Weather lookups and fixed samples: no archive, profile or device data. */
const publicOperations = [
  "getServiceStatus",
  "searchPlaces",
  "findAddress",
  "findStation",
  "resolvePoint",
  "nearbyWeatherSources",
  "previewRegion",
  "getExtendedLead",
  "getEnvironmentDay",
  "getSurfaceDay",
  "getStormDay",
  "getAlertDay",
  "getQuakeDay",
  "weatherDay",
  "homeForecast",
  "homeOfficialCoastal",
  "homeSurfForecast",
  "pinTerrain",
  "homePastWeather",
  "homeForecastHistory",
  "homeWeatherAnniversaries",
  "astronomyDay",
  "auroraOutlook",
  "garmentTemplates",
  "answerTools",
  "componentCatalog",
  "componentPreview",
];
/** These authenticate each request themselves and must stay reachable through a configured gateway. */
const agentOperations = ["agentCapabilities", "agentTool", "agentBoardPublish", "agentVisual", "mcp", "botOutfits"];
const documentation = ["/docs", "/redoc", "/openapi.json", "/openapi-jq", "/endpoints", "/help", "/tools"];
const publicPrefixes = ["/docs/", "/routes/", "/report-art/"];

/** Plat also serves every operation under snake_case and kebab-case names. */
const operationKey = (name: string) => name.replace(/[-_]/g, "").toLowerCase();
const operations = new Set([...publicOperations, ...agentOperations].map(operationKey));
const exactPaths = new Set([...staticFiles.map(staticRoute), ...documentation]);

export function isPublicPath(path: string): boolean {
  if (exactPaths.has(path) || appPagePath.test(path) || publicPrefixes.some((prefix) => path.startsWith(prefix))) return true;
  const name = /^\/([A-Za-z_-]+)\/?$/.exec(path)?.[1];
  return name !== undefined && operations.has(operationKey(name));
}

const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
interface GuardedRequest {
  path: string;
  headers: { host?: string; "sec-fetch-site"?: string };
}
interface GuardedResponse {
  status(code: number): { json(data: unknown): void };
  setHeader(name: string, value: string): void;
}

export function requireLoopbackUnlessPublic(req: GuardedRequest, res: GuardedResponse, next: () => void): void {
  if (isPublicPath(req.path)) {
    next();
    return;
  }
  if (req.headers["sec-fetch-site"] === "cross-site" || !loopbackHost.test(req.headers.host ?? "")) {
    res.status(403).json({ error: "The local archive is available only through the loopback host." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  next();
}


