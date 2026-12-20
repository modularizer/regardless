import { describe, expect, it } from "vitest";
import { cloudForecastIndex, cloudForecastRequest, radarRequest, rasterFeedMetadata, rasterFeedPlan, satelliteIndex, satelliteRequest } from "./raster-feeds.js";
const when = (at: string) => Date.parse(at);
const now = when("2026-12-17T22:00:00Z");
const input = { latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles", date: "2026-12-15" };
describe("named raster sources", () => {
  it("requests an exact historical radar frame on a five-minute boundary", () => {
    const plan = rasterFeedPlan({ ...input, feed: "radar" }, now);
    const { image, observed } = radarRequest(plan);
    expect(image.origin).toBe("https://mesonet.agron.iastate.edu");
    expect(image.searchParams.get("TIME")).toBe("2026-12-15T20:00:00Z");
    expect(image.searchParams.get("BBOX")).toBe("-124.25,42,-118.25,46");
    expect(rasterFeedMetadata(plan, observed)).toMatchObject({ kind: "observation", issuedAt: null, validAt: "2026-12-15T20:00:00.000Z" });
  });
  it("does not request future or out-of-coverage radar, and honors an archived hour", () => {
    expect(() => rasterFeedPlan({ ...input, feed: "radar", date: "2026-12-19" }, now)).toThrow("future");
    expect(() => rasterFeedPlan({ ...input, feed: "radar", longitude: 3 }, now)).toThrow("contiguous");
    const hour = when("2026-12-15T17:07:00Z");
    expect(radarRequest(rasterFeedPlan({ ...input, feed: "radar", hour }, now)).observed).toBe(when("2026-12-15T17:05:00Z"));
  });
  it("locks satellite export to a catalogued scan and does not invent catalog gaps", () => {
    const plan = rasterFeedPlan({ ...input, feed: "satellite" }, now);
    expect(satelliteIndex(plan).searchParams.get("time")).toBe("1797321600000,1797407999999");
    const a = { objectid: 10, start_time: when("2026-12-15T19:00:00Z"), end_time: when("2026-12-15T19:09:00Z") };
    const b = { objectid: 11, start_time: when("2026-12-15T20:00:00Z"), end_time: when("2026-12-15T20:09:00Z") };
    const exportRequest = satelliteRequest(plan, { features: [{ attributes: a }, { attributes: b }] });
    expect(exportRequest.observed).toBe(b.end_time);
    expect(JSON.parse(exportRequest.image.searchParams.get("mosaicRule") ?? "{}")).toEqual({
      mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [b.objectid],
    });
    expect(exportRequest.image.searchParams.get("adjustAspectRatio")).toBe("false");
    expect(() => satelliteRequest(plan, { features: [] })).toThrow("no archived");
    expect(() => satelliteRequest(plan, { error: { code: 400 } })).toThrow("usable list");
    expect(() => satelliteRequest(plan, { features: [{ attributes: { ...a, end_time: now + 1000 } }] })).toThrow("no archived");
  });
  it("pins the valid time and newest available run for a future cloud map", () => {
    const plan = rasterFeedPlan({ ...input, feed: "cloud-forecast", date: "2026-12-18", hour: when("2026-12-18T17:00:00Z") }, now);
    const catalog = { times: "2026-12-18T00:00:00Z/2026-12-19T00:00:00Z/PT1H",
      runs: "2026-12-16T12:00:00Z/2026-12-18T00:00:00Z/PT12H" };
    const { image, metadata } = cloudForecastRequest(plan, catalog);
    expect(cloudForecastIndex().searchParams.get("LAYERS")).toBe("GDPS_15km_TotalCloudCover");
    expect(image.searchParams.get("TIME")).toBe("2026-12-18T17:00:00Z");
    expect(image.searchParams.get("DIM_REFERENCE_TIME")).toBe("2026-12-17T12:00:00Z");
    expect(image.searchParams.get("BBOX")).toBe("42,-124.25,46,-118.25");
    expect(metadata).toMatchObject({ kind: "forecast", issuedAt: "2026-12-17T12:00:00.000Z", validAt: "2026-12-18T17:00:00.000Z" });
  });
  it("does not guess missing, invalid or off-date WMS times", () => {
    const plan = rasterFeedPlan({ ...input, feed: "cloud-forecast", date: "2026-12-18" }, now);
    const slots = { times: "2026-12-18T03:00:00Z,2026-12-19T08:00:00Z", runs: "2026-12-17T12:00:00Z" };
    expect(() => cloudForecastRequest(plan, slots)).toThrow("no cloud forecast");
    expect(() => cloudForecastRequest(plan, { ...slots, times: "2026-02-30T12:00:00Z" })).toThrow("exact time catalog");
    expect(() => cloudForecastRequest(plan, { ...slots, runs: "2026-12-18T00:00:00Z" })).toThrow("no cloud forecast");
  });
});
