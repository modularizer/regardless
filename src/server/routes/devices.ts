/** Home sensors, thermostats and webcam analysis. */
import {
  homeAssistantHistory,
  listHomeAssistant,
  readHomeAssistant,
  saveHomeAssistant,
  testHomeAssistant,
} from "../../home-assistant/local.js";
import { archivedSensorPreview } from "../../weather/sensor-preview-archive.js";
import { importLocalSensor, listLocalSensors, localSensorHistory } from "../../local-sensors/import.js";
import { listThermostats, readThermostat, saveThermostat, testThermostat, thermostatHistory } from "../../thermostat/local.js";
import { analyzeWebcamLink } from "../../webcam-classification/analyze-link.js";
import { recordWebcamColors } from "../../webcam-classification/color-recording.js";
import { ClassificationError } from "../../webcam-classification/contract.js";
import { webcamClassifications } from "../../webcam-classification/store.js";
import type { HttpApp } from "../http-types.js";
import { sensorGet, sensorId, sensorPost } from "../http.js";

let cameraLinkRuns = 0;

export function mountDeviceRoutes(app: HttpApp): void {
  sensorPost(app, "testThermostat", (db, input) => archivedSensorPreview(db, "thermostat", () => testThermostat(input)));
  sensorPost(app, "saveThermostat", (db, input) => saveThermostat(db, input), 201);
  sensorPost(app, "readThermostat", (db, input) => readThermostat(db, sensorId(input)));
  sensorGet(app, "thermostatHistory", async (db, query) => ({ readings: await thermostatHistory(db, sensorId(query)) }));
  sensorPost(app, "testHomeAssistant", (db, input) => archivedSensorPreview(db, "home-assistant", () => testHomeAssistant(input)));
  sensorPost(app, "saveHomeAssistant", (db, input) => saveHomeAssistant(db, input), 201);
  sensorPost(app, "readHomeAssistant", (db, input) => readHomeAssistant(db, sensorId(input)));
  sensorGet(app, "homeAssistantHistory", (db, query) => homeAssistantHistory(db, sensorId(query)));
  sensorPost(app, "importLocalSensor", importLocalSensor, 201);
  sensorGet(app, "localSensorHistory", async (db, query) => ({ readings: await localSensorHistory(db, sensorId(query)) }));
  sensorGet(app, "localSensors", async (db) => {
    const [thermostats, homeAssistant, sensors] = await Promise.all([listThermostats(db), listHomeAssistant(db), listLocalSensors(db)]);
    return { thermostats, homeAssistant, sensors };
  });
  sensorGet(app, "webcamClassifications", async (db, query) => ({ classifications: await webcamClassifications(db, sensorId(query)) }));
  sensorPost(
    app,
    "analyzeWebcamLink",
    async (db, input) => {
      if (cameraLinkRuns >= 2) throw new ClassificationError("Camera analysis is busy. Try again shortly.", 429);
      cameraLinkRuns++;
      try {
        return await analyzeWebcamLink(db, input);
      } finally {
        cameraLinkRuns--;
      }
    },
    201,
  );
  sensorPost(
    app,
    "analyzeWebcamColors",
    async (db, input) => {
      if (!input || typeof input !== "object" || !("regions" in input) || !("captureId" in input))
        throw new ClassificationError("Choose a saved frame and sky and ground regions.");
      if (cameraLinkRuns >= 2) throw new ClassificationError("Camera analysis is busy. Try again shortly.", 429);
      cameraLinkRuns++;
      try {
        return await recordWebcamColors(db, input.captureId, input.regions);
      } finally {
        cameraLinkRuns--;
      }
    },
    201,
  );
}
