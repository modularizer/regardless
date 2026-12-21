/** Run the existing archive transfers from the current browser page after OTP pairing. */
import { browserWeatherSync, syncEndpoint } from "../sync/browser-sync.js";
import { syncHomeLayout } from "../sync/browser-home-layout.js";
import { syncRaster } from "../sync/browser-raster.js";
import { syncWebcam } from "../sync/browser-webcam.js";
import { syncReportCheckins } from "../sync/browser-reports.js";
import { syncTrails } from "../sync/browser-trails.js";
import { syncWardrobe } from "../sync/browser-wardrobe.js";
import { syncPrivateLog } from "../sync/browser-personal-log.js";
import { downloadedArchivePreference } from "./indexeddb-weather.js";
import { isProfileId } from "../storage/household-domain.js";
import { record } from "../weather/model.js";

/** Pairing is handled by the connection dialog; each remote port still validates its token and scope. */
export async function syncServerConnection(input: unknown) {
  const value = record(input);
  const mode = (["both", "download", "upload"] as const).find((mode) => mode === value.mode);
  if (typeof value.server !== "string" || typeof value.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value.token) || !mode)
    throw new Error("Choose a valid server connection.");
  const server = syncEndpoint(value.server).origin;
  const { token, profile, kind } = value;
  if (kind === "weather") {
    const result = await browserWeatherSync(server, token, mode);
    if (result.downloaded) {
      try {
        localStorage.setItem(downloadedArchivePreference, server);
      } catch {
        /* The in-page event also selects the archive when preferences are unavailable. */
      }
      globalThis.dispatchEvent(new CustomEvent("regardless:weather-synced", { detail: { origin: server } }));
    }
    const count = (result.downloaded?.inserted ?? 0) + (result.uploaded?.inserted ?? 0);
    return { summary: count ? `${count} weather captures synced.` : "Saved weather is up to date." };
  }
  if (!isProfileId(profile)) throw new Error("This connection link needs its paired profile.");
  const transfer =
    kind === "personal"
      ? syncPrivateLog
      : kind === "wardrobe"
        ? syncWardrobe
        : kind === "trails"
          ? syncTrails
          : kind === "webcam"
            ? syncWebcam
            : kind === "raster"
              ? syncRaster
              : null;
  if (kind === "layout") {
    const result = await syncHomeLayout(server, token, mode, profile);
    if (result.uploaded === "conflict" || result.downloaded === "conflict")
      return { summary: "Both layouts kept because their edits conflict." };
    if (result.uploaded === "unsupported" || result.downloaded === "unsupported")
      return { summary: "Both layouts kept; some content is unsupported." };
    return { summary: "Home layout sync finished." };
  }
  if (kind === "report" || kind === "checkin") {
    const result = await syncReportCheckins(server, token, mode, profile, kind);
    return { summary: transferSummary(result) };
  }
  if (!transfer) throw new Error("This archive connection is not supported.");
  return { summary: transferSummary(await transfer(server, token, mode, profile)) };
}
function transferSummary(result: { uploaded: unknown; downloaded: unknown }) {
  const stats = [record(result.uploaded), record(result.downloaded)];
  const count = (key: string) => stats.reduce((total, row) => total + (typeof row[key] === "number" ? row[key] : 0), 0);
  return (
    `${count("inserted") + count("updated")} records synced.` + (count("conflict") ? ` ${count("conflict")} conflicts kept unchanged.` : "")
  );
}
