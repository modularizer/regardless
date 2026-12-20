import { describe, expect, it } from "vitest";
import { decodePersonalLog, encodePersonalLog, samePersonalLog } from "./personal-log.js";

const source = {
  version: 1, id: "b08c9a82-a7c1-4ce4-8ac9-d8e52fae2611", kind: "observation",
  latitude: 44.02001, longitude: -121.2, timezone: "America/Los_Angeles",
  // The second 01:30 on the fall-back Sunday must remain the second one.
  validAt: "2026-11-01T09:30:00.000Z", recordedAt: "2026-11-01T19:31:00.123Z",
  notes: "Wardrobe and custom metric snapshots.", measurements: { temperatureC: 1 },
  wardrobe: [{ id: "aa4ce06f-5ec2-4427-8c1d-660adc74c128", label: "Test shirt", garment: "base",
    material: "cotton", warmth: "light", color: "#aa4433", accentColor: null, pattern: "solid", cut: "short-sleeve", notes: "", state: "wear" }],
  customMetrics: [{ id: "2c7e996b-0e22-4ef6-9164-ac7f32072191", label: "Creek", unit: "cm", value: 5 }],
};

describe("private log replication", () => {
  it("preserves exact times, location, and historical wardrobe and metric definitions", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const entry = decodePersonalLog(source, now);
    expect(encodePersonalLog(entry)).toEqual(source);
    expect(samePersonalLog(entry, decodePersonalLog(encodePersonalLog(entry), now))).toBe(true);
    expect(samePersonalLog(entry, { ...entry, notes: "Different content with the same UUID" })).toBe(false);
  });

  it("validates time at original capture, not at transfer, while rejecting impossible dates", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const forecast = { ...source, kind: "forecast", recordedAt: "2026-10-31T12:00:00.000Z", wardrobe: [] };
    expect(decodePersonalLog(forecast, now).valid_at.toISOString()).toBe(source.validAt);
    expect(() => decodePersonalLog({ ...forecast, recordedAt: "2026-12-16T12:00:00.000Z" }, now)).toThrow();
    expect(() => decodePersonalLog({ ...source, validAt: "2026-02-30T09:30:00.000Z" }, now)).toThrow();
    expect(() => decodePersonalLog({ ...source, owner: "somebody-else" }, now)).toThrow();
    expect(() => decodePersonalLog({ ...source, wardrobe: [{ ...source.wardrobe[0], state: "other" }] }, now)).toThrow();
  });
});
