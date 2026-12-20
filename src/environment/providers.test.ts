/** Keep environmental source timestamps and missing values honest. */
import { describe, expect, it } from "vitest";
import { airPoints, fireReports } from "./providers.js";
const place = { latitude: 44.0582, longitude: -121.3153, timezone: "America/Los_Angeles", date: "2026-07-15" };
describe("environment time and place", () => {
  it("does not manufacture air-quality values or shift to the wrong local day", () => {
    const source = JSON.stringify({
      hourly: {
        time: ["2026-07-15T03:00", "2026-07-15T07:00", "2026-07-15T08:00"],
        us_aqi: [21, 0, null],
        pm2_5: [5, null, 8.2],
        pm10: [7, null, null],
      },
    });
    expect(airPoints(source, place)).toEqual([
      { time: "2026-07-15T07:00:00.000Z", aqi: 0, pm25: null, pm10: null },
      { time: "2026-07-15T08:00:00.000Z", aqi: null, pm25: 8.2, pm10: null },
    ]);
  });
  it("selects the latest nearby geometry without leaking future fire reports", () => {
    const here = [place.longitude, place.latitude];
    const point = (date: string, coordinates: number[]) => ({ date, type: "Point", coordinates });
    const body = JSON.stringify({
      events: [
        {
          id: "one",
          title: "One",
          geometry: [point("2026-07-16T12:00:00Z", here), point("2026-07-15T21:00:00Z", here), point("2026-07-13T21:00:00Z", here)],
        },
        { id: "far", title: "Far", geometry: [point("2026-07-15T21:00:00Z", [12, 12])] },
      ],
    });
    expect(fireReports(body, place)).toEqual([{ id: "one", title: "One", at: "2026-07-15T21:00:00.000Z", distanceKm: 0 }]);
  });
});
