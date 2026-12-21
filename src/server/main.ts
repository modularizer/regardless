/** Compose the loopback service: guards first, then routes. Each route group lives in ./routes. */
import { createServer } from "@modularizer/plat";
import type { IncomingMessage, ServerResponse } from "node:http";
import { authenticateAgent } from "../answer-tools/agent-identity.js";
import { startStructuredArchiveBackfill } from "../archive/structured-backfill.js";
import { startHistoryPrewarm } from "../archive/prewarm.js";
import { WeatherApi } from "../api/WeatherApi.js";
import { observeHostRequest } from "./host-monitor.js";
import type { HttpApp } from "./http-types.js";
import { mountInstalledAiRoutes } from "./installed-ai-routes.js";
import { requirePasswordOutsideLoopback } from "./remote-password.js";
import { requireLoopbackUnlessPublic } from "./route-access.js";
import { mountProfileScope } from "./routes/profile-scope.js";
import { mountImageRoutes } from "./routes/images.js";
import { mountPersonalRoutes } from "./routes/personal.js";
import { mountMarineRoutes } from "./routes/marine.js";
import { mountDeviceRoutes } from "./routes/devices.js";
import { mountForecastRoutes } from "./routes/forecasts.js";
import { mountAdminRoutes } from "./routes/admin.js";
import { mountHomeRoutes } from "./routes/home.js";
import { mountAgentRoutes } from "./routes/agents.js";
import { mountAgentBoardRoutes } from "./routes/agent-boards.js";
import { mountWardrobeRoutes } from "./routes/wardrobe.js";
import { mountSkyRoutes } from "./routes/sky.js";
import { mountSportsRoutes } from "./routes/sports.js";
import { mountAssetRoutes } from "./routes/assets.js";
import { mountWeatherSync } from "./routes/weather-sync.js";
import { mountTunnelPairing } from "./tunnel-pairing.js";

const port = Number(process.env.PORT ?? 3000);
const server = createServer({ port, host: process.env.HOST ?? "127.0.0.1", rpc: false, cors: false, errorExposure: "none" });
// Plat does not publish types for the Express app it returns.
const app = server.getApp() as HttpApp;
app.disable("x-powered-by");
app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
  const started = performance.now();
  const identity = authenticateAgent(req.headers.authorization);
  res.once("finish", () =>
    observeHostRequest({
      method: req.method ?? "GET",
      pathname: (req.url ?? "/").split("?")[0] ?? "/",
      status: res.statusCode,
      durationMs: performance.now() - started,
      ...(identity ? { agentId: identity.id } : {}),
    }),
  );
  next();
});
// Public, non-sensitive discovery endpoint so optional clients can find a running server.
app.get("/connectionStatus", (_req: IncomingMessage, res: ServerResponse) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ service: "regardless", version: 1 }));
});
mountTunnelPairing(app);
app.use(requirePasswordOutsideLoopback);
mountInstalledAiRoutes(app);
// The sync endpoint is separately authenticated and restricted to the configured origin.
mountWeatherSync(app);
app.use(requireLoopbackUnlessPublic);
mountProfileScope(app);
mountImageRoutes(app);
mountPersonalRoutes(app);
mountMarineRoutes(app);
mountDeviceRoutes(app);
mountForecastRoutes(app);
mountAdminRoutes(app);
mountHomeRoutes(app);
mountAgentRoutes(app);
mountAgentBoardRoutes(app);
mountWardrobeRoutes(app);
mountSkyRoutes(app);
mountSportsRoutes(app);
server.register(WeatherApi);
mountAssetRoutes(app);
server.listen();
startHistoryPrewarm();
startStructuredArchiveBackfill();
