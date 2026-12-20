import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { savePersonalWeather } from "../personal-weather/log.js";
import { evaluateOutfit, observedOutfit, OutfitInputError, suggestOutfit, type OutfitObservation } from "./outfit.js";

const coordinates = { latitude: 42.5513, longitude: -110.4546 };
const target = { ...coordinates, temperatureC: 3, activity: "Hiking", windSpeedKmh: 18, precipitationMm: 0 };
function observation(id: string, patch: Partial<OutfitObservation> = {}): OutfitObservation {
  return {
    id,
    valid_at: new Date("2026-02-01T10:00:00Z"),
    activity: "hiking",
    comfort: "just-right",
    clothing: "Shirt, wool socks",
    layers_kept_on: "Fleece",
    layers_taken_off: "Shirt",
    layers_added: "Rain shell, Wool socks",
    notes: "A ridge walk.",
    measurements: { temperatureC: 4, windSpeedKmh: 18, precipitationMm: 0 },
    ...patch,
  };
}
describe("outfit suggestion", () => {
  it("copies an actual comfortable outfit and excludes layers taken off", () => {
    const warm = observation("warm", { measurements: { temperatureC: 3, windSpeedKmh: 18, precipitationMm: 0 }, comfort: "warm" });
    const comfortable = observation("comfortable");
    const result = evaluateOutfit(target, [warm, comfortable]);
    expect(result.outfit).toEqual({ items: ["wool socks", "Fleece", "Rain shell"], observationId: "comfortable" });
    expect(result.counts).toEqual({ reviewed: 2, similar: 2, justRight: 1, cold: 0, warm: 1, unrated: 0 });
    expect(observedOutfit(comfortable)).not.toContain("Shirt");
  });
  it("does not substitute conflicting conditions or infer missing optional weather", () => {
    const result = evaluateOutfit(target, [
      observation("rain", { measurements: { temperatureC: 3, windSpeedKmh: 18, precipitationMm: 4 } }),
      observation("heat", { measurements: { temperatureC: 13, windSpeedKmh: 18 } }),
      observation("running", { activity: "Running" }),
      observation("partial", { activity: "", measurements: { temperatureC: 3 } }),
    ]);
    expect(result.outfit?.observationId).toBe("partial");
    expect(result.evidence).toMatchObject([{ missingConditions: ["activity", "windSpeedKmh", "precipitationMm"] }]);
    expect(result.reason).toMatch(/partially comparable/);
  });
  it("returns insufficient without usable comfort evidence and rejects unsafe numeric input", () => {
    expect(evaluateOutfit(target, [observation("cold", { comfort: "cold" })])).toMatchObject({
      status: "insufficient",
      outfit: null,
      counts: { cold: 1 },
    });
    expect(evaluateOutfit(target, [observation("blank", { clothing: "", layers_added: "", layers_kept_on: "" })]).status).toBe(
      "insufficient",
    );
    expect(() => evaluateOutfit({ ...target, temperatureC: NaN }, [])).toThrow(OutfitInputError);
  });
});
const connection = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!connection)("outfit suggestion storage", () => {
  it("uses only saved observations from the selected place", async () => {
    const db = new Database(connection ?? "");
    const record = {
      ...coordinates,
      timezone: "UTC",
      localTime: "2026-01-01T10:00",
      notes: "Trip",
      kind: "observation",
      measurements: { temperatureC: 3, windSpeedKmh: 18, precipitationMm: 0 },
      activity: "Hiking",
      comfort: "just-right",
      clothing: "Fleece",
    };
    const id = randomUUID();
    try {
      await savePersonalWeather(db, { ...record, id });
      await savePersonalWeather(db, { ...record, latitude: record.latitude + 1, id: randomUUID(), clothing: "Wrong place" });
      const answer = await suggestOutfit(db, target);
      expect(answer).toMatchObject({ status: "suggested", outfit: { items: ["Fleece"], observationId: id }, counts: { reviewed: 1 } });
    } finally {
      await db.close();
    }
  });
});
