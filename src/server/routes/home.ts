import { prepareArchiveSql } from "../../archive/sql-backfill.js";
import { ArchiveSqlError, runArchiveSql } from "../../weather/archive-sql.js";
import { parseWeeklyLocation } from "../../weather/location-query.js";
import { dateInZone, shiftDay, validDay } from "../../weather/model.js";
import { askLiveData, askLiveRelay, openAskLiveRelay } from "../ask-live-relay.js";
import { LocalInterpreterError } from "../../answer-tools/host-weather-model.js";
/** Home layout, artwork, push subscriptions and reviewed public reports. */
import { requestHistoryWarm } from "../../archive/prewarm.js";
import { readOfficialCoastal } from "../../weather/nws-coastal.js";
import { configuredCollectionPlaces } from "../../archive/configured-places.js";
import { installedAskRunnerChoices, runInstalledAskQuestion } from "../../answer-tools/installed-ask-runners.js";
import {
  HostAskError,
  bridgeHostPrograms,
  isHostProgramModel,
  runHostConversation,
  runHostProgram,
} from "../../answer-tools/host-claude-bridge.js";
import { installedAskAccess } from "../installed-ai-routes.js";
import { allowedAskModels, homeAskModels } from "../../answer-tools/history-plan-platform.js";
import { planHomeAsk } from "../../answer-tools/home-ask-plan.js";
import { readHomeAsset } from "../../answer-tools/home-assets.js";
import { readHomeLayout, saveHomeLayout } from "../../answer-tools/home-layout.js";
import {
  WebPushError,
  readPushStatus,
  removePushSubscription,
  savePushSubscription,
  sendProfilePush,
} from "../../notifications/web-push.js";
import { personalOwner } from "../../storage/personal-scope.js";
import { listSavedPublicReports, reviewPublicReports, savePublicReport } from "../../weather-reports/references.js";
import { localDatabase } from "../../webcams/archive.js";
import { sensorError } from "../http-errors.js";
import type { LocalAdminRequest, LocalAdminResponse, LocalWriteRequest, LogResponse, HttpApp } from "../http-types.js";
import { localWrite, sensorDb, sensorGet, sensorPost } from "../http.js";

const testPushCooldown = new Map<string, number>();

type HomeAssetResponse = LogResponse & { setHeader(name: string, value: string): void; end(bytes: Buffer): void };

export function mountHomeRoutes(app: HttpApp): void {
  app.get("/homeOfficialCoastal", async (req: { query?: Record<string, unknown> }, res: LocalAdminResponse) => {
    const { region, date } = req.query ?? {};
    res.setHeader("Cache-Control", "no-store");
    if (typeof region !== "string" || typeof date !== "string") {
      res.status(400).json({ error: "Choose a supported coastal region and date." });
      return;
    }
    try {
      res.json(await readOfficialCoastal(region, date));
    } catch {
      res.status(400).json({ error: "Choose a supported coastal region and date." });
    }
  });
  app.get("/homeAskModels", async (req: LocalAdminRequest, res: LocalAdminResponse) => {
    const [catalog, access] = await Promise.all([homeAskModels(), installedAskAccess(req).catch(() => ({ owner: false }))]);
    const [runners, hostPrograms] = await Promise.all([
      installedAskRunnerChoices(access).catch(() => []),
      access.owner ? bridgeHostPrograms() : null,
    ]);
    const hostModels = hostPrograms?.models ?? [];
    const visibleRunners = access.owner
      ? runners
          .filter((runner) => !hostModels.some((model) => model.id.startsWith(runner.id + ":")))
          .map((runner) => {
            const reason = hostPrograms?.reasons.get(runner.id);
            return !runner.available && reason ? { ...runner, reason } : runner;
          })
      : [];
    const models = allowedAskModels(
      [...catalog.models, ...hostModels, ...visibleRunners.filter((runner) => runner.available)],
      access.owner,
    );
    const preferred = models.some((model) => model.id === catalog.preferred) ? catalog.preferred : undefined;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ...catalog,
      ...(preferred ? { preferred } : { preferred: undefined }),
      models,
      runners: visibleRunners,
      localToolAccess: access.owner,
      superuser: access.owner,
    });
  });
  app.post("/nativeAskUiTool", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const relay = askLiveRelay(req.body);
    if (!relay) return res.status(404).json({ status: "no-live-tab" });
    res.json(await relay.request(askLiveData(req.body).request));
  });
  app.post("/nativeAskUiResult", (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const relay = askLiveRelay(req.body),
      { id, result } = askLiveData(req.body);
    if (!relay || typeof id !== "string" || !relay.respond(id, result)) return res.status(404).json({ status: "expired" });
    res.json({ status: "accepted" });
  });
  app.post("/askArchiveSql", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const data = askLiveData(req.body),
      now = new Date();
    let place;
    try {
      place = parseWeeklyLocation(data, now);
    } catch {
      return res.status(400).json({ status: "invalid-location" });
    }
    const latest = shiftDay(dateInZone(now, place.timezone), -1);
    const from = data.from ?? "1940-01-01",
      through = data.through ?? latest;
    if (
      typeof from !== "string" ||
      typeof through !== "string" ||
      !validDay(from) ||
      !validDay(through) ||
      from < "1940-01-01" ||
      through > latest ||
      from > through
    )
      return res.status(400).json({ status: "invalid-window", detail: "Use completed dates from 1940 onward." });
    try {
      // Cold windows have a short inline warm-up. The normal collection worker
      // continues larger windows without holding the chat request open.
      const io = res as LogResponse & { once?(event: "close", fn: () => void): void; off?(event: "close", fn: () => void): void };
      const controller = new AbortController();
      const close = () => controller.abort();
      io.once?.("close", close);
      let coverage;
      try {
        coverage = await prepareArchiveSql(place, data.sql, from, through, latest, now, controller.signal);
      } finally {
        io.off?.("close", close);
      }
      const pending = (coverage.observations?.uncheckedBuckets ?? 0) + (coverage.estimates?.uncheckedBuckets ?? 0);
      const hasWeatherDays = [coverage.observations, coverage.estimates].some(
        (source) => source && Object.values(source.series).some((series) => series.days > 0),
      );
      const result = await runArchiveSql(place, data.sql, from, through);
      const status =
        pending && (!hasWeatherDays || !result.rows.length) ? "archive-incomplete" : result.rows.length ? "found" : "no-records";
      return res.json({ status, ...result, coverage });
    } catch (error) {
      if (error instanceof ArchiveSqlError) return res.status(400).json({ status: "invalid-sql", detail: error.message });
      // Expose only bounded, relevant SQL diagnostics, never SQL errors with service internals.
      const code = (error as { code?: string })?.code;
      const detail =
        code === "42703"
          ? "An output expression references a column not in the advertised weather relation."
          : code === "42803"
            ? "Group all non-aggregated expressions or aggregate them."
            : code === "57014"
              ? "This SQL exceeded the database statement timeout."
              : code === "42883"
                ? "A function received incompatible arguments; check PostgreSQL argument types."
                : "The database could not finish this archive query.";
      return res.status(422).json({ status: "query-unavailable", detail });
    }
  });
  app.post("/planHomeAsk", async (req: LocalAdminRequest & LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    const cancellation = new AbortController();
    (res as LogResponse & { once?(event: string, callback: () => void): void }).once?.("close", () => cancellation.abort());
    try {
      const input = req.body;
      const model =
        input && typeof input === "object"
          ? "model" in input
            ? input.model
            : "workflow" in input && input.workflow && typeof input.workflow === "object" && "model" in input.workflow
              ? input.workflow.model
              : undefined
          : undefined;
      const access = await installedAskAccess(req, true);
      const superuserOnly =
        typeof model === "string" &&
        (model === "host-openai" || model.startsWith("host-claude-code") || model.startsWith("host-codex-cli"));
      if (superuserOnly && !access.owner) {
        res.status(403).json({ status: "forbidden", error: "This model needs a superuser." });
        return;
      }
      if (input && typeof input === "object" && "native" in input && input.native === true) {
        if (!isHostProgramModel(model) || !model.startsWith("host-claude-code:") || !("allowCloud" in input) || input.allowCloud !== true) {
          res.status(400).json({ status: "invalid" });
          return;
        }
        if (!access.owner) {
          res.json({ status: "native-unavailable" });
          return;
        }
        const response = res as LogResponse & {
          once?(event: string, callback: () => void): void;
          setHeader?(name: string, value: string): void;
          write?(chunk: string): void;
          end?(): void;
        };
        const cancel = cancellation;
        const wantsStream = req.headers.accept === "application/x-ndjson" && !!response.write && !!response.end;
        const emit = (event: object) => {
          if (!cancel.signal.aborted) response.write?.(JSON.stringify(event) + "\n");
        };
        if (wantsStream) {
          response.setHeader?.("Content-Type", "application/x-ndjson");
          response.setHeader?.("Cache-Control", "no-store");
          response.setHeader?.("X-Accel-Buffering", "no");
          emit({ type: "progress", label: "Connecting to Claude Code" });
          const relay = openAskLiveRelay(emit);
          try {
            const answer = await runHostConversation(
              model,
              { ...(input as Record<string, unknown>), uiKey: relay?.key },
              cancel.signal,
              (event) => emit({ type: "progress", ...event }),
            );
            emit({ type: "result", ...answer });
          } catch (error) {
            emit({ type: "error", message: error instanceof HostAskError ? error.message : "Claude Code could not complete the request." });
          } finally {
            relay?.close();
            if (!cancel.signal.aborted) response.end?.();
          }
        } else {
          const answer = await runHostConversation(model, input as Record<string, unknown>, cancel.signal);
          if (!cancel.signal.aborted) res.json(answer);
        }
      } else if (isHostProgramModel(model)) {
        const answer = await planHomeAsk(
          input,
          access.owner ? (config) => runHostProgram(model, config, undefined, undefined, cancellation.signal) : undefined,
          cancellation.signal,
        );
        if (!cancellation.signal.aborted) res.json(answer);
      } else if (model === "host-claude-code") {
        res.json(
          await planHomeAsk(input, access.owner ? (config) => runInstalledAskQuestion("host-claude-code", config, access) : undefined),
        );
      } else {
        const answer = await planHomeAsk(input, undefined, cancellation.signal);
        if (!cancellation.signal.aborted) res.json(answer);
      }
    } catch (error) {
      if (cancellation.signal.aborted) return;
      if (error instanceof HostAskError && error.rejectedReply) {
        res.status(422).json({ error: error.message, rejectedReply: error.rejectedReply });
      } else
        res.status(503).json({
          error:
            error instanceof HostAskError || error instanceof LocalInterpreterError
              ? error.message
              : "The configured model couldn’t interpret this question.",
        });
    }
  });
  app.post("/warmHomeHistory", (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    res.json({ queued: requestHistoryWarm(req.body) });
  });
  app.get("/homeCollectionPlaces", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res, false)) return;
    res.json(await configuredCollectionPlaces());
  });
  app.get("/pushStatus", async (_req: unknown, res: LogResponse) => {
    try {
      res.json(await readPushStatus(localDatabase()));
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "savePushSubscription", savePushSubscription);
  sensorPost(app, "removePushSubscription", removePushSubscription);
  sensorPost(app, "testProfilePush", async (db, input) => {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length)
      throw new WebPushError("The test uses a fixed notification.");
    const owner = personalOwner(),
      now = Date.now();
    for (const [id, at] of testPushCooldown) if (now - at >= 30_000) testPushCooldown.delete(id);
    if (testPushCooldown.has(owner) || testPushCooldown.size >= 64)
      throw new WebPushError("Wait 30 seconds before sending another test.", 429);
    testPushCooldown.set(owner, now);
    return sendProfilePush(db, {
      title: "Regardless test",
      body: "Notifications are on for this device.",
      path: "/ask.html",
      image: "/pwa-icon-512.png",
      actions: [
        { action: "ask", title: "Open Ask", path: "/ask.html" },
        { action: "forecast", title: "Forecast", path: "/" },
      ],
    });
  });
  app.get("/homeLayout", async (_req: unknown, res: LogResponse) => {
    const db = localDatabase();
    try {
      res.json({ layout: await readHomeLayout(db), canSave: !!db });
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "saveHomeLayout", async (db, input) => ({ layout: await saveHomeLayout(db, input), canSave: true }));
  app.get("/homeAsset/:id", async (req: { params: { id: string } }, res: HomeAssetResponse) => {
    const db = sensorDb(res);
    if (!db) return;
    try {
      const asset = await readHomeAsset(db, req.params.id);
      if (!asset) {
        res.status(404).json({ error: "Home artwork not found." });
        return;
      }
      res.setHeader("Content-Type", asset.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox");
      res.setHeader("Cache-Control", "private, no-store");
      res.end(asset.bytes);
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.post("/reviewPublicWeather", async (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      res.json(await reviewPublicReports(req.body));
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "savePublicWeather", savePublicReport);
  sensorGet(app, "savedPublicWeather", listSavedPublicReports);
}
