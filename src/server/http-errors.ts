import { ProviderArchiveError } from "../weather/provider-archive.js";
/** Map expected domain errors to their status; everything else is an opaque 503. */
import { BoardError } from "../answer-tools/agent-board.js";
import { AgentMvpToolError } from "../answer-tools/agent-mvp.js";
import { AgentRegistryError } from "../answer-tools/agent-registry.js";
import { AgentReleaseError } from "../answer-tools/agent-release-workflow.js";
import { AppearanceError } from "../answer-tools/appearance.js";
import { CalendarEventError } from "../personal-weather/calendar-domain.js";
import { CheckinError } from "../answer-tools/checkins.js";
import { CurrentForecastHistoryError } from "../answer-tools/current-forecast-history.js";
import { CustomReportError } from "../answer-tools/custom-reports.js";
import { ForecastChangeWatchError } from "../answer-tools/forecast-change-watches.js";
import { ForecastTrustPolicyError } from "../answer-tools/forecast-trust-policy.js";
import { HistoryPlanError } from "../answer-tools/history-plan.js";
import { HomeAssetError } from "../answer-tools/home-assets.js";
import { HomeLayoutError } from "../answer-tools/home-layout.js";
import { HouseholdObservationError } from "../answer-tools/household-observation.js";
import { ObservationPlanError } from "../answer-tools/observation-plan.js";
import { OutfitWeatherUnavailable } from "../answer-tools/outfit-weather.js";
import { OutfitInputError } from "../answer-tools/outfit.js";
import { ServerVisualError } from "../answer-tools/server-visual.js";
import { SnowVerificationError } from "../answer-tools/snow.js";
import { VisualGetError } from "../answer-tools/visual-get.js";
import { WeatherComponentError } from "../answer-tools/weather-components.js";
import { WeeklyForecastEvolutionError } from "../answer-tools/weekly-forecast-evolution.js";
import { AstronomyInputError } from "../astronomy/day.js";
import { AuroraObservationError } from "../aurora/observations.js";
import { AuroraError } from "../aurora/provider.js";
import { HomeAssistantError } from "../home-assistant/local.js";
import { SensorImportError } from "../local-sensors/import.js";
import { WebPushError } from "../notifications/web-push.js";
import { CustomMetricError } from "../personal-weather/custom-metrics.js";
import { GarmentPhotoPlanError } from "../personal-weather/garment-photo-plan.js";
import { WeatherLogError } from "../personal-weather/log.js";
import { WardrobeError } from "../personal-weather/wardrobe.js";
import { GroomingConnectorError } from "../sports/grooming-connector.js";
import { SportsReportError } from "../sports/store.js";
import { HouseholdError } from "../storage/household.js";
import { ThermostatError } from "../thermostat/local.js";
import { PublicWeatherError } from "../weather-reports/discovery.js";
import { ClassificationError } from "../webcam-classification/contract.js";
import type { LogResponse } from "./http-types.js";

export function logError(res: LogResponse, error: unknown) {
  if (
    error instanceof WeatherLogError ||
    error instanceof CustomMetricError ||
    error instanceof SportsReportError ||
    error instanceof AstronomyInputError ||
    error instanceof AuroraObservationError ||
    error instanceof AuroraError ||
    error instanceof GroomingConnectorError ||
    error instanceof WardrobeError
  ) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  res.status(503).json({ error: "Weather log unavailable. Check the local database and migrations." });
}
export function sensorError(res: LogResponse, error: unknown) {
  if (error instanceof ProviderArchiveError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (
    error instanceof WebPushError ||
    error instanceof AgentReleaseError ||
    error instanceof HomeLayoutError ||
    error instanceof HomeAssetError ||
    error instanceof PublicWeatherError ||
    error instanceof HouseholdError ||
    error instanceof HouseholdObservationError ||
    error instanceof AgentRegistryError ||
    error instanceof CustomReportError ||
    error instanceof AppearanceError ||
    error instanceof ServerVisualError ||
    error instanceof VisualGetError ||
    error instanceof WeatherComponentError ||
    error instanceof CurrentForecastHistoryError ||
    error instanceof WeeklyForecastEvolutionError ||
    error instanceof ForecastTrustPolicyError ||
    error instanceof ForecastChangeWatchError ||
    error instanceof CheckinError ||
    error instanceof CalendarEventError ||
    error instanceof AgentMvpToolError ||
    error instanceof BoardError ||
    error instanceof ThermostatError ||
    error instanceof HomeAssistantError ||
    error instanceof SensorImportError ||
    error instanceof ClassificationError ||
    error instanceof OutfitInputError ||
    error instanceof OutfitWeatherUnavailable ||
    error instanceof SnowVerificationError ||
    error instanceof HistoryPlanError ||
    error instanceof ObservationPlanError ||
    error instanceof WardrobeError ||
    error instanceof GarmentPhotoPlanError
  ) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  res.status(503).json({ error: "Sensor storage unavailable. Check the local archive and migrations." });
}

