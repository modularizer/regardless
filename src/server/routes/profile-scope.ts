/** Run profile-owned routes as the selected household member. */
import { requireHouseholdProfile } from "../../storage/household.js";
import { primaryProfileId, withPersonalOwner } from "../../storage/personal-scope.js";
import { sensorError } from "../http-errors.js";
import type { LogResponse, HttpApp } from "../http-types.js";
import { sensorDb } from "../http.js";

const profilePaths = [
  "pushStatus",
  "savePushSubscription",
  "removePushSubscription",
  "testProfilePush",
  "homeLayout",
  "saveHomeLayout",
  "homeAsset",
  "reviewPublicWeather",
  "savePublicWeather",
  "savedPublicWeather",
  "forecastBlend",
  "forecastTrustPolicy",
  "draftForecastTrustPolicy",
  "saveForecastTrustPolicy",
  "currentForecastHistory",
  "weatherLanding",
  "forecastChangeWatches",
  "forecastChangeNotices",
  "createForecastChangeWatch",
  "stopForecastChangeWatch",
  "getPersonalWeather",
  "savePersonalWeather",
  "draftObservation",
  "saveHouseholdObservations",
  "customMetrics",
  "saveCustomMetric",
  "askOutfit",
  "askCheckins",
  "saveAskCheckin",
  "finishAskCheckin",
  "listCalendarEvents",
  "saveCalendarEvent",
  "deleteCalendarEvent",
  "myWardrobe",
  "saveWardrobeItem",
  "removeWardrobeItem",
  "wardrobePhoto",
  "uploadWardrobePhoto",
  "removeWardrobePhoto",
  "sportsReports",
  "sportsReport",
  "sportsPhoto",
  "saveSportsReport",
  "uploadSportsPhoto",
  "auroraObservations",
  "saveAuroraObservation",
  "customReports",
  "saveCustomReport",
  "agentBoardStart",
];

export function mountProfileScope(app: HttpApp): void {
  app.use(
    profilePaths.map((name) => "/" + name),
    async (
      req: { headers: { "x-regardless-profile"?: string }; baseUrl: string; query: { profile?: unknown } },
      res: LogResponse,
      next: () => void,
    ) => {
      const image = req.baseUrl === "/wardrobePhoto" || req.baseUrl === "/sportsPhoto" || req.baseUrl === "/homeAsset";
      const header = req.headers["x-regardless-profile"],
        viaImage = image ? req.query.profile : undefined;
      if (header !== undefined && viaImage !== undefined && header !== viaImage) {
        res.status(400).json({ error: "Profile selections do not agree." });
        return;
      }
      const profile = header ?? viaImage ?? primaryProfileId;
      if (profile === primaryProfileId) {
        withPersonalOwner(primaryProfileId, next);
        return;
      }
      const db = sensorDb(res);
      if (!db) return;
      try {
        const id = await requireHouseholdProfile(db.pool, profile);
        withPersonalOwner(id, next);
      } catch (error) {
        sensorError(res, error);
      }
    },
  );
}

