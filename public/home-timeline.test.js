import { describe, expect, it } from "vitest";
import { homeTimelineLayer, journalTimelineEntries } from "./home-timeline.js";

describe("Home timeline layers", () => {
  it("opens an in-place view only for a direct journal or outfit request", () => {
    expect(homeTimelineLayer("Show my timeline.")).toBe("log");
    expect(homeTimelineLayer("Show me my outfit history")).toBe("outfits");
    expect(homeTimelineLayer("What should I wear today?")).toBeNull();
    expect(homeTimelineLayer("What recordings do I have for July?")).toBeNull();
  });
  it("keeps plans separate from what was actually worn and retains layer changes", () => {
    const entry = {
      id: "entry",
      validAt: "2026-12-16T22:00:00Z",
      clothing: "Fleece",
      activity: "Trail run",
      comfort: "just-right",
      wardrobe: [{ label: "Rain shell", state: "removed" }],
      measurements: { temperatureC: 0 },
    };
    expect(journalTimelineEntries([{ ...entry, kind: "observation" }], true)).toMatchObject([
      { kind: "recorded", title: "Trail run", facts: ["Fleece", "Just right", "32°F", "Took off: Rain shell"] },
    ]);
    expect(journalTimelineEntries([{ ...entry, kind: "forecast" }], true)).toHaveLength(0);
    expect(journalTimelineEntries([{ ...entry, kind: "forecast" }])).toMatchObject([{ kind: "forecast", title: "Trail run" }]);
    expect(journalTimelineEntries([{ ...entry, validAt: "nope" }])).toEqual([]);
  });
});
