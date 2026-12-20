import { syncHomeLayout } from "../sync/browser-home-layout.js";
import { localPersonal } from "./personal-store.js";
import { syncRaster } from "../sync/browser-raster.js";
import { syncWebcam } from "../sync/browser-webcam.js";
import { syncReportCheckins } from "../sync/browser-reports.js";
import { syncTrails } from "../sync/browser-trails.js";
import { syncWardrobe } from "../sync/browser-wardrobe.js";
import { syncPrivateLog } from "../sync/browser-personal-log.js";
import { browserWeatherSync, syncEndpoint } from "../sync/browser-sync.js";
import { downloadedArchivePreference } from "./indexeddb-weather.js";
import type { SyncMode } from "../sync/archive-sync.js";

const origin = document.querySelector<HTMLInputElement>("#host")!;
const token = document.querySelector<HTMLInputElement>("#token")!;
const status = document.querySelector<HTMLElement>("#status")!;
const start = document.querySelector<HTMLButtonElement>("#start")!;
const options = [...document.querySelectorAll<HTMLButtonElement>("[data-mode]")];
const preferences = "regardless-weather-sync-settings:v1";
let mode: SyncMode = "off";
let kind: "weather" | "personal" | "wardrobe" | "trails" | "webcam" | "raster" | "report" | "checkin" | "layout" = "weather";
let profile: string | undefined;
const personal = document.querySelector<HTMLButtonElement>("#sync-personal")!;
const extraChoices = new Map(
  ["webcam", "raster", "report", "checkin", "layout"].map((id) => [
    id,
    {
      button: document.querySelector<HTMLButtonElement>("#sync-" + id)!,
      description: document.querySelector<HTMLElement>("#" + id + "-description")!,
    },
  ]),
);
const trails = document.querySelector<HTMLButtonElement>("#sync-trails")!;
const trailDescription = document.querySelector<HTMLElement>("#trail-description")!;
const wardrobe = document.querySelector<HTMLButtonElement>("#sync-wardrobe")!;
const wardrobeDescription = document.querySelector<HTMLElement>("#wardrobe-description")!;
const weather = document.querySelector<HTMLButtonElement>("#sync-weather")!;
const profiles = document.querySelector<HTMLElement>("#sync-profiles")!;
const profileId = document.querySelector<HTMLElement>("#sync-profile-id")!;
const description = document.querySelector<HTMLElement>("#personal-description")!;
const weatherDescription = document.querySelector<HTMLElement>("#weather-description")!;
const wrap = document.querySelector<HTMLElement>("#sync-profile-wrap")!;
const pref = () => (kind === "weather" ? preferences : preferences + ":private");
function ready() {
  start.disabled = mode === "off" || (kind !== "weather" && !profile);
}
async function choose(value: typeof kind) {
  kind = value;
  profile = undefined;
  tokensReset();
  select("off");
  personal.setAttribute("aria-pressed", String(kind === "personal"));
  weather.setAttribute("aria-pressed", String(kind === "weather"));
  description.hidden = kind !== "personal";
  trailDescription.hidden = kind !== "trails";
  trails.setAttribute("aria-pressed", String(kind === "trails"));
  wardrobeDescription.hidden = kind !== "wardrobe";
  wardrobe.setAttribute("aria-pressed", String(kind === "wardrobe"));
  for (const [id, controls] of extraChoices) {
    controls.button.setAttribute("aria-pressed", String(kind === id));
    controls.description.hidden = kind !== id;
  }
  wrap.hidden = kind === "weather";
  weatherDescription.hidden = kind === "personal";
  profiles.replaceChildren();
  profileId.textContent = "";
  if (kind === "weather") return;
  try {
    const list = await localPersonal.profiles();
    if (kind !== value) return;
    for (const entry of list.profiles) {
      if ((value === "webcam" || value === "raster") && entry.id !== "self-hosted") continue;
      const option = document.createElement("button");
      option.type = "button";
      option.dataset.profileId = entry.id;
      option.textContent = entry.name;
      option.setAttribute("aria-pressed", "false");
      option.onclick = () => {
        profile = entry.id;
        profileId.textContent = "Browser profile ID: " + entry.id;
        for (const node of profiles.querySelectorAll("button")) node.setAttribute("aria-pressed", String(node === option));
        ready();
      };
      profiles.append(option);
    }
  } catch {
    if (kind === value) status.textContent = "Could not open browser profiles.";
  }
}
function tokensReset() {
  token.value = "";
  status.textContent = "Nothing syncs until you choose Sync now.";
}
personal.onclick = () => void choose("personal");
for (const [id, controls] of extraChoices)
  controls.button.onclick = () => void choose(id as "webcam" | "raster" | "report" | "checkin" | "layout");
trails.onclick = () => void choose("trails");
wardrobe.onclick = () => void choose("wardrobe");
weather.onclick = () => void choose("weather");
function select(value: SyncMode) {
  mode = value;
  for (const button of options) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  ready();
}
try {
  const settings = JSON.parse(localStorage.getItem(pref()) ?? "{}");
  if (typeof settings.origin === "string") origin.value = settings.origin;
  if (options.some((button) => button.dataset.mode === settings.mode)) select(settings.mode);
} catch {
  /* A private browser may deny local preferences. */
}

for (const button of options)
  button.addEventListener("click", () => {
    select(button.dataset.mode as SyncMode);
    if (mode === "off") {
      try {
        localStorage.removeItem(pref());
      } catch {
        /* The page still has sync off. */
      }
      status.textContent = "Sync is off. Nothing was deleted.";
    }
  });
async function runSync() {
  const current = mode;
  if (current === "off") return;
  const selectedProfile = profile;
  if (kind !== "weather" && !selectedProfile) return;
  start.disabled = true;
  for (const { button } of extraChoices.values()) button.disabled = true;
  personal.disabled = trails.disabled = wardrobe.disabled = weather.disabled = true;
  profiles.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  options.forEach((button) => {
    button.disabled = true;
  });
  status.textContent =
    kind === "raster"
      ? "Syncing saved radar and satellite imagery…"
      : kind === "layout"
        ? "Syncing the paired home layout…"
        : kind === "webcam"
          ? "Syncing the paired camera archive…"
          : kind === "report" || kind === "checkin"
            ? "Syncing the paired personal archive…"
            : kind === "trails"
              ? "Syncing the paired trail reports…"
              : kind === "wardrobe"
                ? "Syncing the paired wardrobe…"
                : kind === "personal"
                  ? "Syncing the paired personal log…"
                  : "Syncing saved weather…";
  try {
    const endpoint = syncEndpoint(origin.value.trim());
    if (kind === "raster" && selectedProfile) {
      const sync = await syncRaster(endpoint.origin, token.value.trim(), current, selectedProfile);
      const summary = (direction: string, result: NonNullable<typeof sync.uploaded>) =>
        `${result.inserted} ${direction} · ${result.exists} already there` +
        (result.conflict ? ` · ${result.conflict} conflicts left unchanged` : "");
      status.textContent = [sync.uploaded && summary("uploaded", sync.uploaded), sync.downloaded && summary("downloaded", sync.downloaded)]
        .filter(Boolean)
        .join(" / ");
      return;
    }
    if (kind === "layout" && selectedProfile) {
      const { uploaded, downloaded } = await syncHomeLayout(endpoint.origin, token.value.trim(), current, selectedProfile);
      if (uploaded === "conflict" || downloaded === "conflict")
        status.textContent = "Both layouts kept. The copies have different edits without a matching common version.";
      else if (uploaded === "unsupported" || downloaded === "unsupported")
        status.textContent = "Both layouts kept. The host layout includes artwork or links that can’t be used in the browser.";
      else if (uploaded === "updated" || uploaded === "inserted") status.textContent = "Home layout uploaded.";
      else if (downloaded === "updated" || downloaded === "inserted") status.textContent = "Home layout downloaded.";
      else if (uploaded === "retained") status.textContent = "The host has newer edits. Upload did not overwrite them.";
      else if (downloaded === "retained") status.textContent = "This device has newer edits. Download did not overwrite them.";
      else if (uploaded === "exists" || downloaded === "exists") status.textContent = "Home layouts already match.";
      else status.textContent = "No saved home layout to transfer.";
      return;
    }
    if ((kind === "wardrobe" || kind === "trails" || kind === "webcam" || kind === "report" || kind === "checkin") && selectedProfile) {
      const key = token.value.trim();
      const sync =
        kind === "report" || kind === "checkin"
          ? await syncReportCheckins(endpoint.origin, key, current, selectedProfile, kind)
          : await (kind === "trails" ? syncTrails : kind === "webcam" ? syncWebcam : syncWardrobe)(
              endpoint.origin,
              key,
              current,
              selectedProfile,
            );
      const summary = (direction: string, result: NonNullable<typeof sync.uploaded>) =>
        `${result.inserted} new ${direction} · ${result.updated} updated · ${result.exists} already there` +
        (result.retained ? ` · ${result.retained} newer items kept` : "") +
        (result.conflict ? ` · ${result.conflict} conflicts left unchanged` : "");
      status.textContent = [sync.uploaded && summary("uploaded", sync.uploaded), sync.downloaded && summary("downloaded", sync.downloaded)]
        .filter(Boolean)
        .join(" / ");
      return;
    }
    if (kind === "personal" && selectedProfile) {
      const sync = await syncPrivateLog(endpoint.origin, token.value.trim(), current, selectedProfile);
      const summary = (direction: string, result: NonNullable<typeof sync.uploaded>) =>
        `${result.inserted} ${direction} · ${result.exists} already there` +
        (result.conflict ? ` · ${result.conflict} conflicting IDs left unchanged` : "");
      status.textContent = [sync.uploaded && summary("uploaded", sync.uploaded), sync.downloaded && summary("downloaded", sync.downloaded)]
        .filter(Boolean)
        .join(" / ");
      return;
    }
    const result = await browserWeatherSync(endpoint.origin, token.value.trim(), current);
    try {
      localStorage.setItem(pref(), JSON.stringify({ origin: endpoint.origin, mode: current }));
      if (result.downloaded) localStorage.setItem(downloadedArchivePreference, endpoint.origin);
    } catch {
      /* No credential persistence. */
    }
    status.textContent = [
      result.uploaded && `${result.uploaded.inserted} uploaded · ${result.uploaded.existing} already on host`,
      result.downloaded && `${result.downloaded.inserted} downloaded · ${result.downloaded.existing} already on device`,
    ]
      .filter(Boolean)
      .join(" / ");
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Sync couldn’t finish.";
  } finally {
    token.value = "";
    options.forEach((button) => {
      button.disabled = false;
    });
    for (const { button } of extraChoices.values()) button.disabled = false;
    personal.disabled = trails.disabled = wardrobe.disabled = weather.disabled = false;
    profiles.querySelectorAll("button").forEach((button) => {
      button.disabled = false;
    });
    ready();
  }
}
start.addEventListener("click", () => void runSync());

function readConnectionFragment() {
  if (!location.hash || location.hash === "#") return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const host = params.get("server") ?? params.get("host"),
    value = params.get("token"),
    access = params.get("access") ?? "access",
    modeValue = params.get("mode") ?? "both",
    kindValue = params.get("kind") ?? "weather";
  const kinds = ["weather", "personal", "wardrobe", "trails", "webcam", "raster", "report", "checkin", "layout"];
  if (
    !host ||
    !value ||
    !/^[A-Za-z0-9_-]{43}$/.test(value) ||
    !options.some((button) => button.dataset.mode === modeValue) ||
    !kinds.includes(kindValue)
  )
    return null;
  try {
    syncEndpoint(host);
  } catch {
    return null;
  }
  const profileValue = params.get("profile") ?? undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  if (access === "admin") {
    try {
      sessionStorage.setItem("regardless-connection-admin-token", value);
    } catch {
      // Private browsers can deny session storage; the token is still not kept in the URL.
    }
    status.textContent = "Admin token loaded for this tab. Open the host admin page on loopback to use it.";
    return null;
  }
  if (access !== "access") return null;
  return { host, token: value, mode: modeValue as SyncMode, kind: kindValue as typeof kind, profile: profileValue };
}
async function autoConnect(link: NonNullable<ReturnType<typeof readConnectionFragment>>) {
  origin.value = link.host;
  await choose(link.kind);
  if (link.kind !== "weather" && link.profile) {
    const match = [...profiles.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.dataset.profileId === link.profile);
    if (match) match.click();
  }
  select(link.mode);
  token.value = link.token;
  await runSync();
}
const connection = readConnectionFragment();
if (connection) void autoConnect(connection);
