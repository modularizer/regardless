import { describe, expect, it } from "vitest";
import { forecastIdentity } from "./forecast.js";

describe("forecastIdentity", () => {
  it("distinguishes forecast issuance from target time", () => {
    const base = {
      provider: "example",
      locationKey: "cell",
      issuedAt: "2026-01-01T00:00:00Z",
      targetAt: "2026-01-02T00:00:00Z",
      retrievedAt: "2026-01-01T00:01:00Z",
      metric: "temperature",
      value: 2,
      unit: "C",
      sourceHash: "hash",
    };
    expect(forecastIdentity(base)).not.toBe(forecastIdentity({ ...base, issuedAt: "2026-01-01T06:00:00Z" }));
    expect(forecastIdentity(base)).toBe(forecastIdentity({ ...base, retrievedAt: "2026-01-01T00:03:00Z" }));
  });
});
