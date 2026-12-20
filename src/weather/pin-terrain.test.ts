import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSource } from "./upstream.js";
import { pinTerrain } from "./pin-terrain.js";

vi.mock("./upstream.js", async (original) => ({
  ...(await original<typeof import("./upstream.js")>()),
  getSource: vi.fn(),
}));
const place = { latitude: 44.05823, longitude: -121.31532, timezone: "America/Los_Angeles", scope: "selected-us-pin" };
const reply = (value: unknown, coords = { x: -121.3153, y: 44.0582 }) => ({
  body: JSON.stringify({ location: coords, value }), retrievedAt: "2026-12-18T00:00:00Z", expires: 0,
});
beforeEach(() => vi.resetAllMocks());

describe("automatically look up terrain at a pin", () => {
  it.each([["1080.248", 1080.2], [0, 0], ["-22.4", -22.4]])("accepts EPQS Meters value %s", async (raw, elevationM) => {
    vi.mocked(getSource).mockResolvedValue(reply(raw));
    await expect(pinTerrain(place)).resolves.toEqual({ elevationM, source: "USGS 3DEP" });
    const [url, , limits] = vi.mocked(getSource).mock.calls[0]!;
    expect(url.hostname).toBe("epqs.nationalmap.gov");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ x: "-121.3153", y: "44.0582", units: "Meters" });
    expect(limits?.timeout).toBeLessThan(2000);
  });
  it.each([null, "", "1e3", -1000000, 10000])("falls back for missing or invalid terrain (%s)", async raw => {
    vi.mocked(getSource).mockResolvedValue(reply(raw));
    await expect(pinTerrain(place)).resolves.toEqual({ elevationM: null, source: null });
  });
  it("rejects the wrong location and gracefully handles provider failures", async () => {
    vi.mocked(getSource).mockResolvedValueOnce(reply(100, { x: -120, y: 44 })).mockRejectedValueOnce(new Error("timeout"));
    await expect(pinTerrain(place)).resolves.toEqual({ elevationM: null, source: null });
    await expect(pinTerrain(place)).resolves.toEqual({ elevationM: null, source: null });
  });
  it("does not send unselected or non-US pins to EPQS", async () => {
    await expect(pinTerrain({ ...place, scope: undefined })).resolves.toEqual({ elevationM: null, source: null });
    await expect(pinTerrain({ ...place, timezone: "Europe/Paris" })).resolves.toEqual({ elevationM: null, source: null });
    expect(getSource).not.toHaveBeenCalled();
  });
});
