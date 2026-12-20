/** In-memory host scoreboard. Inputs must be supplied by trusted server-side instrumentation. */
import { isProfileId } from "../storage/household.js";

const trafficSeconds = 3_600,
  activeSeconds = 600,
  actionLimit = 48,
  agentLimit = 80;
const maxDurationMs = 600_000;
const idPattern = /^[a-z][a-z0-9_-]{0,47}(?![\s\S])/;
const uiPaths = new Set([
  "/",
  "/ask.html",
  "/host-dashboard",
  "/host-dashboard.html",
  "/release-review",
  "/release-review.html",
  "/ai-tools",
  "/ai-tools.html",
  "/wardrobe.html",
  "/sports.html",
  "/marine.html",
  "/sensors.html",
  "/watch.html",
]);
const agentPaths = new Set([
  "/mcp",
  "/agentCapabilities",
  "/agentTool",
  "/agentVisual",
  "/botOutfits",
  "/componentCatalog",
  "/agentBoardPublish",
]);
const weatherPaths = new Set([
  "/currentForecastHistory",
  "/weatherLanding",
  "/weeklyForecastEvolution",
  "/weatherDay",
  "/forecastBlend",
  "/astronomyDay",
  "/auroraOutlook",
  "/getEnvironmentDay",
  "/getSurfaceDay",
  "/getStormDay",
  "/getAlertDay",
]);
const recordPaths = new Set([
  "/getPersonalWeather",
  "/savePersonalWeather",
  "/savedPublicWeather",
  "/askHistory",
  "/draftObservation",
  "/householdProfiles",
  "/myWardrobe",
  "/savedAstronomyDays",
]);
const actions = new Set([
  "search",
  "record",
  "render",
  "publish-board",
  "review-weather",
  "pair-agent",
  "unpair-agent",
  "inspect-repo",
  "edit-branch",
  "draft-pr",
  "review-release",
  "approve-release",
  "reject-release",
  "publish-release",
]);
const states = new Set(["started", "succeeded", "failed", "denied", "pending", "approved", "rejected"]);
type ActionInput = { agentId: string; action: string; state: string; profileId?: string };
type RequestInput = { method: string; pathname: string; status: number; durationMs: number; agentId?: string };
type Action = ActionInput & { at: string };
type RequestTotals = { requests: number; clientErrors: number; serverErrors: number; durationMs: number };
type Frame = { second: number; byRoute: Map<string, RequestTotals> };
type AgentFrame = { second: number; count: number };
type Agent = { lastSeen: number; requests: AgentFrame[] };
const newTotals = (): RequestTotals => ({ requests: 0, clientErrors: 0, serverErrors: 0, durationMs: 0 });
const millis = (now: Date | number) => Number(now);
const second = (ms: number) => Math.floor(ms / 1000);
const slot = (s: number, size: number) => ((s % size) + size) % size;
const validAgent = (id: unknown): id is string => typeof id === "string" && idPattern.test(id);

function routeCategory(pathname: string): string {
  const path = pathname.slice(0, 1024).split(/[?#]/, 1)[0] ?? "";
  if (agentPaths.has(path) || /^\/agentBoard(?:Stream|Component)\//.test(path)) return "Agent tools";
  if (/^\/(api\/admin(?:\/|$)|admin(?:\/|$))/.test(path)) return "Administration";
  if (uiPaths.has(path)) return "App pages";
  if (weatherPaths.has(path)) return "Weather queries";
  if (recordPaths.has(path)) return "Records";
  if (/^\/(webcamImage|rasterImage|homeAsset|wardrobePhoto|sportsPhoto)\//.test(path)) return "Media";
  if (/\.(?:css|js|svg|png|webmanifest)$/.test(path)) return "App assets";
  return "Other";
}

export function createHostMonitor() {
  const frames: Frame[] = [];
  const agents = new Map<string, Agent>();
  const history: { when: number; value: Action }[] = [];
  function observeRequest({ method, pathname, status, durationMs, agentId }: RequestInput, now: Date | number = Date.now()) {
    const ms = millis(now);
    if (!Number.isFinite(ms) || !Number.isInteger(status) || status < 100 || status > 599 || typeof method !== "string") return;
    const s = second(ms),
      index = slot(s, trafficSeconds);
    let frame = frames[index];
    if (frame?.second !== s) frames[index] = frame = { second: s, byRoute: new Map() };
    const route = routeCategory(pathname),
      numbers = frame.byRoute.get(route) ?? newTotals();
    numbers.requests++;
    if (status >= 500) numbers.serverErrors++;
    else if (status >= 400) numbers.clientErrors++;
    numbers.durationMs += Number.isFinite(durationMs) ? Math.min(maxDurationMs, Math.max(0, durationMs)) : 0;
    frame.byRoute.set(route, numbers);
    if (!validAgent(agentId)) return;
    let person = agents.get(agentId);
    if (!person) {
      for (const [id, entry] of agents) if (ms - entry.lastSeen >= activeSeconds * 1000) agents.delete(id);
      if (agents.size >= agentLimit) return;
      person = { lastSeen: ms, requests: [] };
      agents.set(agentId, person);
    }
    person.lastSeen = Math.max(person.lastSeen, ms);
    const bucket = slot(s, activeSeconds),
      activity = person.requests[bucket];
    if (activity?.second === s) activity.count++;
    else person.requests[bucket] = { second: s, count: 1 };
  }
  function observeAction({ agentId, action, state, profileId }: ActionInput, now: Date | number = Date.now()) {
    const ms = millis(now);
    if (!Number.isFinite(ms) || !validAgent(agentId)) return;
    const profile = profileId?.length === 36 || profileId === "self-hosted" ? profileId : undefined;
    history.push({
      when: ms,
      value: {
        at: new Date(ms).toISOString(),
        agentId,
        action: actions.has(action) ? action : "other",
        state: states.has(state) ? state : "other",
        ...(isProfileId(profile) ? { profileId: profile } : {}),
      },
    });
    if (history.length > actionLimit) history.shift();
  }
  function snapshot(now: Date | number = Date.now()) {
    const ms = millis(now),
      s = second(ms),
      all = newTotals();
    const byRoute = new Map<string, RequestTotals>();
    function combine(target: RequestTotals, value: RequestTotals) {
      target.requests += value.requests;
      target.clientErrors += value.clientErrors;
      target.serverErrors += value.serverErrors;
      target.durationMs += value.durationMs;
    }
    for (const frame of frames)
      if (frame && frame.second > s - trafficSeconds && frame.second <= s) {
        for (const [route, count] of frame.byRoute) {
          const current = byRoute.get(route) ?? newTotals();
          combine(current, count);
          byRoute.set(route, current);
          combine(all, count);
        }
      }
    const active = [];
    for (const [id, person] of agents) {
      if (ms - person.lastSeen >= activeSeconds * 1000) {
        agents.delete(id);
        continue;
      }
      if (person.lastSeen > ms) continue;
      let requests = 0;
      for (const item of person.requests) if (item && item.second > s - activeSeconds && item.second <= s) requests += item.count;
      if (requests) active.push({ id, lastSeen: new Date(person.lastSeen).toISOString(), requests });
    }
    return {
      asOf: new Date(ms).toISOString(),
      traffic: {
        windowMinutes: 60,
        requests: all.requests,
        clientErrors: all.clientErrors,
        serverErrors: all.serverErrors,
        averageDurationMs: all.requests ? Math.round(all.durationMs / all.requests) : null,
        routes: [...byRoute]
          .map(([route, { requests, clientErrors, serverErrors }]) => ({ route, requests, clientErrors, serverErrors }))
          .sort((a, b) => b.requests - a.requests || a.route.localeCompare(b.route)),
      },
      agents: { windowMinutes: 10, active: active.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || a.id.localeCompare(b.id)) },
      recentActions: history
        .filter((event) => event.when <= ms && event.when > ms - trafficSeconds * 1000)
        .sort((a, b) => b.when - a.when)
        .map((event) => ({ ...event.value })),
    };
  }
  return { observeRequest, observeAction, snapshot };
}
const host = createHostMonitor();
export const observeHostRequest = host.observeRequest;
export const observeHostAction = host.observeAction;
export const hostMonitorSnapshot = host.snapshot;
