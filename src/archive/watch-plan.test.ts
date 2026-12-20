import { describe, expect, it } from "vitest";
import { expandWatchPlan, watchPlanPreview } from "./watch-plan.js";

const bend = { latitude: 44.05817, longitude: -121.31531 };
const region = { ...bend, name: "Bend", radiusKm: 15, spacingKm: 10 };
const deg = Math.PI / 180;
function distanceKm(a: typeof bend, b: typeof bend) {
  const h =
    Math.sin(((a.latitude - b.latitude) * deg) / 2) ** 2 +
    Math.cos(a.latitude * deg) * Math.cos(b.latitude * deg) * Math.sin(((a.longitude - b.longitude) * deg) / 2) ** 2;
  return 12742.0176 * Math.asin(Math.sqrt(Math.min(1, h)));
}

describe("archive watch plans", () => {
  it("still accepts a coordinate array and deduplicates by capture key", () => {
    const map = expandWatchPlan([bend, { ...bend, latitude: 44.05818 }]);
    expect([...map.keys()]).toEqual(["44.0582,-121.3153"]);
  });

  it("samples a geographic disk, including the center exactly once even across overlapping regions and places", () => {
    const preview = watchPlanPreview({ places: [bend], regions: [region, { ...region, name: "Central Oregon" }] });
    expect(preview.count).toBe(9);
    expect(preview.points[0]?.key).toBe("44.0582,-121.3153");
    const distances = preview.points.map((p) => distanceKm(p, bend));
    expect(Math.max(...distances)).toBeCloseTo(Math.SQRT2 * 10, 2);
    expect(distances.filter((d) => Math.abs(d - 10) < 0.01)).toHaveLength(4);
    expect(watchPlanPreview({ regions: [{ ...region, radiusKm: 10 }] }).count).toBe(5);
  });

  it("samples safely around the date line and a pole and deduplicates their equivalent representations", () => {
    const dateLine = { ...region, latitude: 0, longitude: 180 };
    const cross = watchPlanPreview({ places: [{ latitude: 0, longitude: -180 }], regions: [dateLine] });
    expect(cross.count).toBe(9);
    expect(cross.points.some((p) => p.longitude < -179.8)).toBe(true);
    expect(cross.points.some((p) => p.longitude > 179.8)).toBe(true);
    const pole = watchPlanPreview({
      places: [{ latitude: 90, longitude: 90 }],
      regions: [
        { ...region, latitude: 90, longitude: 0 },
        { ...region, latitude: 90, longitude: 120 },
      ],
    });
    expect(pole.count).toBe(9);
    expect(Math.max(...pole.points.map((p) => distanceKm(p, { latitude: 90, longitude: 0 })))).toBeCloseTo(Math.SQRT2 * 10, 2);
    expect(pole.points.every((p) => Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180)).toBe(true);
  });

  it("rejects oversized plans, input errors and dense regions before generating any thousands of points", () => {
    expect(() => expandWatchPlan({ regions: [{ ...region, radiusKm: 300, spacingKm: 1 }] })).toThrow("20 capture points");
    expect(() => expandWatchPlan({ regions: [{ ...region, radiusKm: 30, spacingKm: 10 }] })).toThrow("20 capture points");
    expect(() => expandWatchPlan(Array.from({ length: 21 }, (_, i) => ({ latitude: i, longitude: 0 })))).toThrow("20 capture points");
    expect(() => expandWatchPlan({ regions: [{ ...region, spacingKm: 0.99 }] })).toThrow("between 1 and 300 km");
    expect(() => expandWatchPlan({ regions: [{ ...region, radiusKm: 301 }] })).toThrow("between 1 and 300 km");
    expect(() => expandWatchPlan({ regions: [{ ...region, name: " " }] })).toThrow("needs a name");
    expect(() => expandWatchPlan([{ ...bend, latitude: 91 }])).toThrow("Invalid capture coordinates");
    expect(() => expandWatchPlan({})).toThrow("at least one");
    expect(watchPlanPreview(Array.from({ length: 20 }, (_, i) => ({ latitude: i, longitude: 0 }))).count).toBe(20);
  });

  it("names the malformed part of a plan", () => {
    expect(() => expandWatchPlan(null)).toThrow("Invalid watch-plan entry");
    expect(() => expandWatchPlan({ places: {} })).toThrow("places must be an array");
    expect(() => expandWatchPlan([["44", "-121"]])).toThrow("Invalid watch-plan entry");
    expect(() => expandWatchPlan([{ latitude: "44", longitude: -121 }])).toThrow("numeric latitude and longitude");
    expect(() => expandWatchPlan({ regions: [{ ...region, name: "x".repeat(101) }] })).toThrow("needs a name");
    expect(() => expandWatchPlan({ places: Array(60).fill(bend), regions: Array(41).fill(region) })).toThrow("no more than 100 entries");
  });
});
