import { describe, expect, it } from "vitest";
import { parseClassification } from "./contract.js";
import { measurementsFromTranscript, parseVisibleMeasurement } from "./ocr.js";

const evidence = { taskId: "a", captureId: "b", sha256: "c" };
const envelope = { schema: 1, ...evidence };
describe("webcam weather classification", () => {
  it("keeps uncertain and not-visible distinct from observed absence, and preserves zero confidence", () => {
    expect(
      parseClassification(
        { ...envelope, result: { precipitation: "none-visible", snowCover: "uncertain", sky: "not-visible" }, confidence: 0 },
        evidence,
      ),
    ).toEqual({ result: { precipitation: "none-visible", snowCover: "uncertain", sky: "not-visible" }, confidence: 0 });
  });
  it("rejects wrong images, quantities inferred from scenery, unknown labels and unlabeled readings", () => {
    expect(() => parseClassification({ ...envelope, sha256: "wrong", result: { sky: "clear" } }, evidence)).toThrow("requested image");
    expect(() => parseClassification({ ...envelope, result: { precipitationMm: 2 } }, evidence)).toThrow("Unexpected");
    expect(() => parseClassification({ ...envelope, result: { sky: "blue" } }, evidence)).toThrow("Unknown");
    expect(() => parseClassification({ ...envelope, measurements: [{ rawText: "32 F" }] }, evidence)).toThrow("unambiguous");
  });
  it("preserves photographed source text and normalizes explicit units", () => {
    expect(
      parseClassification(
        { ...envelope, measurements: [{ rawText: "Temperature: 32 °F", confidence: 0.8 }, { rawText: "Humidity 40%" }] },
        evidence,
      ),
    ).toEqual({
      result: {},
      measurements: [
        { metric: "temperature", rawText: "Temperature: 32 °F", shownValue: 32, shownUnit: "°F", value: 0, unit: "°C", confidence: 0.8 },
        { metric: "humidity", rawText: "Humidity 40%", shownValue: 40, shownUnit: "%", value: 40, unit: "%" },
      ],
    });
    expect(parseVisibleMeasurement("Temperature: 500 C")).toBeNull();
    expect(parseVisibleMeasurement("Wind speed: 2 m/s")).toMatchObject({ value: 7.2, unit: "km/h" });
    expect(parseVisibleMeasurement("Pressure: 101 kPa")).toMatchObject({ value: 1010, unit: "hPa" });
  });
  it("silently skips duplicated kinds and unlabeled transcript numbers", () => {
    expect(measurementsFromTranscript("Temperature 4.3 C\nTemperature 8 C\n12:48\nRainfall: 0 mm\n")).toEqual([
      { rawText: "Rainfall: 0 mm" },
    ]);
  });
});
