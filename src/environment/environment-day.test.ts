/** An unreachable provider must be distinguishable from a provider that has no data. */
import { afterEach, expect, it, vi } from "vitest";
import { environmentDay } from "./archive.js";

afterEach(() => vi.unstubAllGlobals());
it("reports which environmental source failed instead of presenting it as missing data", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  const day = await environmentDay({ latitude: 12.3456, longitude: 65.4321, timezone: "UTC", date: "2025-07-15" });
  expect(day).toMatchObject({ air: null, fires: null, errors: ["Air-quality data unavailable.", "Fire reports unavailable."] });
});
