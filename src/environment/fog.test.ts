import { describe, expect, it } from "vitest";
import { captureFog, captureFogRange, fogPoints, parseFogStation } from "./fog.js";

const header = "station,valid,vsby,wxcodes,metar\n";
const q = { latitude: 44.06, longitude: -121.31, date: "2025-12-24", timezone: "America/Los_Angeles" };

describe("measured fog", () => {
  it("archives real KRDM fog and SPECI report times, including compound weather", () => {
    const body =
      header +
      "RDM,2025-12-24 14:25,0.25,FG,KRDM 241425Z 31004KT 1/4SM FG VV002 01/01 A2938 RMK AO2 T00060006\n" +
      "RDM,2025-12-24 15:07,0.50,-RA FG,KRDM 241507Z 29006KT 1/2SM -RA FG VV002 01/01 A2941 RMK AO2 RAB04UPB05E06\n" +
      "RDM,2025-12-25 12:11,0.50,FZFG,KRDM 251211Z AUTO 31004KT 1/2SM FZFG BKN001 OVC050 M01/M01 A2952";
    const series = parseFogStation(body);
    expect(series.station).toBe("KRDM");
    expect(series.points.map((p) => [p.fog, p.code])).toEqual([
      [true, "FG"],
      [true, "-RA FG"],
      [true, "FZFG"],
    ]);
    expect(fogPoints(JSON.stringify(series), q).points.map((p) => p.time)).toEqual([
      "2025-12-24T14:25:00.000Z",
      "2025-12-24T15:07:00.000Z",
    ]);
    expect(series.points[0]?.visibilityKm).toBeCloseTo(0.402336);
  });
  it("recognizes shallow, partial, or patchy fog even with high visibility", () => {
    const body =
      header +
      ["MIFG", "PRFG", "BCFG", "VCFG"]
        .map((code, i) => `RDM,2025-12-24 08:0${i},10.00,M,KRDM 24080${i}Z 01004KT 10SM ${code} SCT010 A2980`)
        .join("\n");
    expect(parseFogStation(body).points.map((p) => [p.fog, p.code])).toEqual([
      [true, "MIFG"],
      [true, "PRFG"],
      [true, "BCFG"],
      [false, "VCFG"],
    ]);
  });
  it("does not infer fog from visibility, mist, remarks, smoke or absent reports", () => {
    const body =
      header +
      "RDM,2025-12-24 08:00,0.25,BR,KRDM 240800Z 00000KT 1/4SM BR VV001 A2980\n" +
      "RDM,2025-12-24 09:00,0.50,FU,KRDM 240900Z 00000KT 1/2SM FU VV001 A2980 RMK FG\n" +
      "RDM,2025-12-24 10:00,0.25,M,M\n" +
      "RDM,2025-12-24 11:00,M,M,KRDM 241100Z NIL\n";
    expect(parseFogStation(body).points.map((p) => [p.fog, p.code])).toEqual([
      [false, "BR"],
      [false, "FU"],
      [null, ""],
    ]);
  });
  it("returns no observation when there is no nearby reporting station, or for a future date", async () => {
    expect(await captureFogRange({ ...q, latitude: 47 }, q.date, new Date("2025-12-25T10:00:00Z"), async () => null)).toBeNull();
    await expect(captureFog({ ...q, date: "2099-01-01" })).resolves.toBeNull();
  });
});

it("reports observed sky and weather without treating vicinity showers as station conditions", () => {
  const csv = [
    "station,valid,vsby,wxcodes,metar",
    "RDM,2026-12-17 17:00,10,,KRDM 171700Z 19008KT 10SM CLR 03/M04 A3004",
    "RDM,2026-12-17 18:00,10,,KRDM 171800Z 19008KT 10SM BKN045 03/M04 A3004",
    "RDM,2026-12-17 19:00,5,-SN,KRDM 171900Z 19008KT 5SM -SN OVC015 M01/M03 A3004",
    "RDM,2026-12-17 20:00,10,VCSH,KRDM 172000Z 19008KT 10SM VCSH SCT025 03/M04 A3004",
  ].join("\n");
  expect(parseFogStation(csv).points.map(({ condition }) => condition)).toEqual(["clear", "overcast", "snow", "partlyCloudy"]);
});

it("archives the reporting station selected for a different region; legacy archive remains readable", async () => {
  const denver = { latitude: 39.86, longitude: -104.67, date: "2026-12-17", timezone: "America/Denver" };
  const now = new Date("2026-12-18T12:00:00Z");
  const found = await captureFogRange(denver, denver.date, now, async (place, start, end, clock, options) => {
    expect([place.latitude, place.longitude, start, end, clock, options?.visibilityOnly]).toEqual([
      39.86,
      -104.67,
      denver.date,
      denver.date,
      now,
      true,
    ]);
    return {
      station: { id: "KDEN", name: "Denver", latitude: 39.86, longitude: -104.67, distanceKm: 0 },
      source: "Denver (KDEN)",
      retrievedAt: "2026-12-18T05:00:00Z",
      temperatures: [],
      winds: [],
      precipitation: [],
      visibility: [{ time: "2026-12-18T04:00:00Z", fog: true, code: "FG", visibilityKm: 0.4 }],
    };
  });
  expect(found?.station).toBe("KDEN");
  expect(fogPoints(JSON.stringify({ station: found?.station, points: found?.points }), denver)).toEqual({
    station: "KDEN",
    points: [{ time: "2026-12-18T04:00:00Z", fog: true, code: "FG", visibilityKm: 0.4 }],
  });
});
