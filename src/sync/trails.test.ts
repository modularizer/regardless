import { describe, expect, it } from "vitest";
import { compareTrailReplica, decodeTrailReplica } from "./trails.js";

const now = Date.parse("2026-12-17T12:00:00.000Z");
const copy = {
  version: 1, recordedAt: "2026-12-16T18:12:00.123Z", report: {
    id: "c15f10d2-29f7-4ca0-8f20-d9299c9f9260", kind: "condition", sport: "hiking", name: "Device track",
    occurredAt: "2026-12-16T18:00:00.000Z", segments: [[{ latitude: 44, longitude: -121, time: "2026-12-16T17:22:00Z" }]],
  },
};
const photo = { mime: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8Dw//9/AAv7A/3dF29HAAAAAElFTkSuQmCC" };

describe("trail-report replication", () => {
  it("retains precise GPX coordinates/times and the capture date", () => {
    const result = decodeTrailReplica(copy, now);
    expect(result.report.segments?.[0]?.[0]?.time).toBe("2026-12-16T17:22:00.000Z");
    expect(result.recordedAt).toBe(copy.recordedAt);
    expect(compareTrailReplica(null, result)).toBe("inserted");
    expect(compareTrailReplica(result, decodeTrailReplica(copy, now))).toBe("exists");
  });
  it("adds a missing photo without turning absence into deletion and preserves different report versions", () => {
    const bare = decodeTrailReplica(copy, now), attached = decodeTrailReplica({ ...copy, photo }, now);
    expect(compareTrailReplica(bare, attached)).toBe("updated");
    expect(compareTrailReplica(attached, bare)).toBe("exists");
    expect(compareTrailReplica(attached, { ...attached, report: { ...attached.report, name: "Another version" } })).toBe("conflict");
    expect(() => decodeTrailReplica({ ...copy, owner: "another profile" }, now)).toThrow();
    expect(() => decodeTrailReplica({ ...copy, photo: { ...photo, mime: "image/svg+xml" } }, now)).toThrow();
  });
});
