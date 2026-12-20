import type { Database } from "../storage/database.js";
import { historicalAnswer } from "./history.js";
import { outfitAnswer } from "./outfit-weather.js";
import { snowReliability } from "./snow.js";

/** Narrow read-only tool contracts shared by the website and operator-run agents. */
const placeFields = {
  latitude: { type: "number", minimum: -90, maximum: 90 },
  longitude: { type: "number", minimum: -180, maximum: 180 },
  timezone: { type: "string", maxLength: 64 },
};
export const answeringTools = [
  {
    name: "history",
    description:
      "Interpret a single past date and measurement at the selected place. Retrieve labeled station measurements and/or ERA5 estimates. Explicit filters bypass interpretation.",
    view: "past-weather-timeline",
    endpoint: { method: "POST", path: "/askHistory" },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["latitude", "longitude", "timezone", "question"],
      properties: {
        ...placeFields,
        question: { type: "string", maxLength: 240 },
        allowCloud: { type: "boolean" },
        filters: {
          type: "object",
          additionalProperties: false,
          required: ["date", "metric"],
          properties: {
            date: { type: "string", format: "date" },
            metric: { enum: ["temperature_2m", "precipitation", "wind_speed_10m"] },
            sourceKind: { enum: ["observed", "estimate", "any"] },
            startHour: { type: "integer", minimum: 0, maximum: 23 },
            endHour: { type: "integer", minimum: 0, maximum: 23 },
            values: {
              type: "array",
              maxItems: 4,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["operator", "value"],
                properties: { operator: { enum: [">", ">=", "<", "<=", "=", "!="] }, value: { type: "number" } },
              },
            },
          },
        },
      },
    },
  },
  {
    name: "outfit",
    description:
      "Suggest an outfit only when the local log contains a comparable, comfortably rated observation. Omit temperature to try the current hourly forecast.",
    view: "outfit-and-evidence",
    endpoint: { method: "POST", path: "/askOutfit" },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["latitude", "longitude"],
      properties: {
        ...placeFields,
        temperatureC: { type: "number", minimum: -120, maximum: 100 },
        activity: { type: "string", maxLength: 300 },
        windSpeedKmh: { type: "number", minimum: 0, maximum: 600 },
        precipitationMm: { type: "number", minimum: 0, maximum: 5000 },
      },
    },
  },
  {
    name: "snow",
    description:
      "Estimate how often an archived Weather.gov forecast mentioning snow was followed by directly observed snow for that place and lead. No percentage without at least ten paired days.",
    view: "snow-rate-and-coverage",
    endpoint: { method: "GET", path: "/askSnow" },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["latitude", "longitude", "timezone", "leadDays"],
      properties: {
        ...placeFields,
        leadDays: { type: "integer", minimum: 1, maximum: 7 },
        source: { const: "weather-gov" },
        fromDate: { type: "string", format: "date" },
        toDate: { type: "string", format: "date" },
      },
    },
  },
] as const;
export function answerTool(db: Database, name: unknown, input: unknown) {
  if (name === "history") return historicalAnswer(input);
  if (name === "outfit") return outfitAnswer(db, input);
  if (name === "snow") return snowReliability(db, input);
  throw new Error("Unknown answer tool. Use history, outfit or snow.");
}
