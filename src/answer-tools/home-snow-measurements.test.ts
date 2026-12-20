import { expect, it, vi } from "vitest";
import { closestSnowStations, homeDailyPrecipitation, parseDailyPrecipitation, homeSnowMeasurements, parseSnowMeasurements, parseSnowStormReports, searchDailyPrecipitation } from "./home-snow-measurements.js";
vi.mock("../weather/upstream.js", () => ({
  getSource: vi.fn(),
  sourceURL(base: string, query: Record<string, string>) {
    return new URL(base + "?" + new URLSearchParams(query));
  },
}));
const place = { latitude: 44.058, longitude: -121.315 };
const report = (values: object) => ({
  DATE: "2024-01-14", STATION: "USC00350694", NAME: "BEND, US", LATITUDE: "44.0569", LONGITUDE: "-121.285",
  SNOW: "51", SNOW_ATTRIBUTES: ",,7,0700", ...values,
});
const catalog = { results: [
  { boundingPoints: [{ coordinates: [-121.285, 44.0569] }], stations: [{ id: "USC00350694", dataTypes: [{ id: "SNOW" }] }] },
  { boundingPoints: [{ coordinates: [-121.305, 44.060] }], stations: [{ id: "USC12345678", dataTypes: [{ id: "SNOW" }] }] },
  { boundingPoints: [{ coordinates: [-122.285, 44.0569] }], stations: [{ id: "USC00000000", dataTypes: [{ id: "SNOW" }] }] },
] };
it("discovers relevant nearby snowfall stations before fetching measurements by ID", async () => {
  expect(closestSnowStations(catalog, place)).toEqual(["USC12345678", "USC00350694"]);
  const read = vi.fn().mockResolvedValueOnce({ body: JSON.stringify(catalog) })
    .mockResolvedValueOnce({ body: JSON.stringify([report({})]) });
  const records = await homeSnowMeasurements(place, "2024-01-13", "2024-01-14", read);
  expect(read.mock.calls[0]?.[0].pathname).toBe("/access/services/search/v1/data");
  expect(read.mock.calls[1]?.[0].searchParams.get("stations")).toBe("USC12345678,USC00350694");
  expect(records).toMatchObject([{ date: "2024-01-14", snowfallCm: 5.1, source: expect.stringContaining("BEND"), kind: "station" }]);
});
it("keeps a real zero and trace, drops a blank snow field and a quality-flagged reading", () => {
  const data = [
    report({ DATE: "2024-01-11", SNOW: " " }),
    report({ DATE: "2024-01-12", SNOW: "5", SNOW_ATTRIBUTES: ",X,7,0700" }),
    report({ DATE: "2024-01-13", SNOW: "0", SNOW_ATTRIBUTES: "T,,7,0700" }),
    report({ DATE: "2024-01-14", SNOW: "0" }),
  ];
  expect(parseSnowMeasurements(data, place, "2024-01-11", "2024-01-14")).toMatchObject([
    { date: "2024-01-13", snowfallCm: 0, trace: true },
    { date: "2024-01-14", snowfallCm: 0, trace: false },
  ]);
});

it("reads daily gauge measurements and does not treat melted snow, absent snow readings, or flagged totals as rain", async () => {
  const data = [
    report({ DATE: "2024-01-08", PRCP: "60", SNOW: "50" }),
    report({ DATE: "2024-01-09", PRCP: "60", SNOW: undefined }),
    report({ DATE: "2024-01-10", PRCP: "60", SNOW: "0", SNOW_ATTRIBUTES: "T,,7,0700" }),
    report({ DATE: "2024-01-11", PRCP: "60", SNOW: "0", PRCP_ATTRIBUTES: "A,,7,0700" }),
    report({ DATE: "2024-01-12", PRCP: "60", SNOW: "0", PRCP_ATTRIBUTES: ",X,7,0700" }),
    report({ DATE: "2024-01-13", PRCP: "38.1", SNOW: "0" }),
    report({ DATE: "2024-01-13", STATION: "USC12345678", LONGITUDE: "-121.50", PRCP: "85", SNOW: "0" }),
  ];
  const read = vi.fn().mockResolvedValueOnce({ body: JSON.stringify(catalog) })
    .mockResolvedValueOnce({ body: JSON.stringify(data) });
  const records = await homeDailyPrecipitation(place, "2024-01-01", "2024-11-29", ["rain"], read);
  expect(read.mock.calls[1]?.[0].searchParams.get("dataTypes")).toBe("PRCP,SNOW");
  expect(records).toMatchObject([{ date: "2024-01-13", rainMm: 38.1, precipitationMm: 38.1, kind: "station" }]);
  expect(parseDailyPrecipitation(data, place, "2024-01-08", "2024-01-09", ["precip"]))
    .toMatchObject([{ precipitationMm: 60, rainMm: null }, { precipitationMm: 60, rainMm: null }]);
});

it("uses the same 2019 report in a full-year search and a one-day lookup", async () => {
  const historic = "2019-02-25";
  const data = [
    report({ DATE: historic, SNOW: "318" }),
    report({ DATE: "2019-02-20", STATION: "USC12345678", LONGITUDE: "-121.305", SNOW: "130" }),
    report({ DATE: "2019-02-26", STATION: "USC12345678", LONGITUDE: "-121.305", SNOW: "30" }),
    report({ DATE: "2019-02-26", SNOW: "450" }), // Don't favor the bigger number when the closer gauge reports.
  ];
  const read = vi.fn().mockImplementation(async (url: URL) => ({
    body: JSON.stringify(url.pathname.includes("/search/") ? catalog : data),
  }));
  const year = await homeDailyPrecipitation(place, "2019-01-01", "2019-12-31", ["snow"], read);
  const exact = await homeDailyPrecipitation(place, historic, historic, ["snow"], read);
  expect(exact).toMatchObject([{ date: historic, snowfallCm: 31.8 }]);
  expect(year.find(x => x.date === historic)).toEqual(exact[0]);
  expect(year.find(x => x.date === "2019-02-26")?.snowfallCm).toBe(3);
  expect(read.mock.calls[0][0].href).toBe(read.mock.calls[2][0].href);
  expect(read.mock.calls[1][0].href).toBe(read.mock.calls[3][0].href);
});

it("runs NOAA and NWS storm sources in parallel and keeps every nearby NOAA report", async () => {
  const date = "2019-02-25";
  const data = [
    report({ DATE: date, STATION: "USC12345678", LONGITUDE: "-121.305", SNOW: "130" }),
    report({ DATE: date, SNOW: "318" }),
  ];
  const storm = (remark: string, qualifier = "M") => ({
    geometry: { type: "Point", coordinates: [-121.30, 44.05] },
    properties: { typetext: "SNOW", valid: "2019-02-26T01:00:00Z", city: "Bend", magf: 18, unit: "INCH", qualifier, remark },
  });
  const features = [storm("18 INCHES OVERNIGHT. 3 INCHES IN THE LAST 90 MINUTES."),
    storm("STORM TOTAL 18 INCHES."), storm("18 INCHES IN 24 HOURS", "E"), storm("18 INCHES IN 30 HOURS"),
    storm("4 INCHES IN 4 HOURS. 18 INCHES TOTAL.")];
  const point = { ...place, timezone: "America/Los_Angeles" };
  expect(parseSnowStormReports({ features }, point, date, date))
    .toMatchObject([{ date, snowfallCm: 45.72, reportKind: "storm" }]);
  let completeCatalog!: (value: { body: string }) => void;
  const read = vi.fn().mockImplementation((url: URL) => url.pathname.includes("/search/") ?
    new Promise(resolve => { completeCatalog = resolve; }) :
    Promise.resolve({ body: JSON.stringify(url.pathname.includes("/lsr.") ? { features } : data) }));
  const pending = searchDailyPrecipitation(point, date, date, ["snow"], true, read);
  expect(read.mock.calls.map(([url]) => url.hostname)).toEqual(["www.ncei.noaa.gov", "mesonet.agron.iastate.edu"]);
  completeCatalog({ body: JSON.stringify(catalog) });
  expect((await pending).days.map(row => row.snowfallCm).sort((a,b) => Number(a) - Number(b))).toEqual([13,31.8,45.72]);
});

it("keeps an independent measured storm report if NOAA is unavailable", async () => {
  const date = "2019-02-25";
  const features = [{
    geometry: { type: "Point", coordinates: [-121.30, 44.05] },
    properties: { typetext: "HEAVY SNOW", valid: "2019-02-25T19:00:00Z", city: "Bend", magf: 13, unit: "INCH", qualifier: "M", remark: "13 INCHES OF SNOW IN 24 HOURS" },
  }];
  const read = vi.fn().mockImplementation((url: URL) => url.pathname.includes("/lsr.") ?
    Promise.resolve({ body: JSON.stringify({ features }) }) : Promise.reject(new Error("NOAA timeout")));
  expect(await searchDailyPrecipitation({ ...place, timezone: "America/Los_Angeles" }, date, date, ["snow"], true, read))
    .toMatchObject({ sourceUnavailable: true, days: [{ date, reportKind: "storm" }] });
});
