import { afterEach, describe, expect, it, vi } from "vitest";
import { captureHail, captureTornado, hailPoints, tornadoPoints } from "./hail.js";

const q = { latitude: 41.2, longitude: -96, date: "2024-04-26", timezone: "America/Chicago" };
const hailHeader = "Time,Size,Location,County,State,Lat,Lon,Comments";
const tornadoHeader = "Time,F_Scale,Location,County,State,Lat,Lon,Comments";
const known = '1705,175,"3 N, Omaha",Douglas,NE,41.2,-96,"Measured size, some accumulation reported"';
const unknown = "1912,UNK,Omaha,Douglas,NE,41.2,-96,Hail reported";
const distant = "1915,250,Lincoln,Lancaster,NE,40.83,-96.68,Outside radius";
const early = "0101,125,Omaha,Douglas,NE,41.2,-96,Overnight storm-day rollover";
const malformed = "1260,400,Omaha,Douglas,NE,41.2,-96,Invalid time";
const hail = [hailHeader, known, known, unknown, distant, early, malformed].join("\r\n");
const tornado = [tornadoHeader, "0006,UNK,Omaha,Douglas,NE,41.26,-96.04,Funnel touched down."].join("\n");
const packet = (csv: string) => JSON.stringify([{ date: "2024-04-26", csv }]);
afterEach(() => vi.unstubAllGlobals());

describe("SPC preliminary reports", () => {
  it("reads diameter in hundredths of an inch, not accumulation; retains unknowns and excludes distant or malformed reports", () => {
    expect(hailPoints(packet(hail), q).points).toEqual([
      {
        time: "2024-04-26T17:05:00.000Z",
        diameterMm: 44.45,
        accumulationMm: null,
        details: "3 N, Omaha, NE · Measured size, some accumulation reported",
      },
      { time: "2024-04-26T19:12:00.000Z", diameterMm: null, accumulationMm: null, details: "Omaha, NE · Hail reported" },
      { time: "2024-04-27T01:01:00.000Z", diameterMm: 31.75, accumulationMm: null, details: "Omaha, NE · Overnight storm-day rollover" },
    ]);
    expect(hailPoints(packet(hail), { ...q, timezone: "UTC", date: "2024-04-27" }).points).toHaveLength(1);
  });

  it("preserves tornado report time and coordinates", () => {
    expect(tornadoPoints(packet(tornado), q).points).toEqual([
      {
        time: "2024-04-27T00:06:00.000Z",
        latitude: 41.26,
        longitude: -96.04,
        details: "Omaha, NE · Funnel touched down.",
      },
    ]);
  });

  it("archives only nearby reports and does not ingest an HTML error as data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: URL) =>
          new Response(
            url.pathname.endsWith("_torn.csv")
              ? url.pathname.includes("240426")
                ? tornado
                : tornadoHeader
              : url.pathname.includes("240426")
                ? hail
                : hailHeader,
          ),
      ),
    );
    const captured = await captureHail(q);
    const twister = await captureTornado(q);
    expect(captured).toMatchObject({ id: "noaa-hail-reports", first: q.date, last: q.date });
    expect(captured!.body).not.toContain("Outside radius");
    expect(hailPoints(captured!.body, q).points).toEqual(hailPoints(packet(hail), q).points);
    expect(twister?.id).toBe("spc-tornado-reports");
    expect(tornadoPoints(twister!.body, q).points).toHaveLength(1);
    expect(() => hailPoints(packet("<html>Service unavailable</html>"), q)).toThrow("Unexpected NOAA SPC storm report CSV");
  });
});

describe("IEM fallback for SPC outages", () => {
  const iemSample = [
    "VALID,VALID2,LAT,LON,MAG,WFO,TYPECODE,TYPETEXT,CITY,COUNTY,STATE,SOURCE,REMARK,UGC,UGCNAME,QUALIFIER",
    "202404261954,2024/04/26 19:54,40.99,-96.60,2.5,OAX,H,HAIL,3 E Davey,Lancaster,NE,Public,delayed report time estimated by radar.,NEC109,Lancaster,M",
    "202404261950,2024/04/26 19:50,40.87,-96.64,None,OAX,T,TORNADO,5 NNE Lincoln,Lancaster,NE,Trained Spotter,,NEC109,Lancaster,",
  ].join("\n");
  const lincoln = { ...q, latitude: 40.99, longitude: -96.63 };

  it("recovers both observed types from the historical IEM format and keeps its own source label", async () => {
    const requests = vi.fn(async (url: URL) =>
      url.hostname === "www.spc.noaa.gov" ? new Response(null, { status: 403 }) : new Response(iemSample),
    );
    vi.stubGlobal("fetch", requests);
    const utc = { ...lincoln, timezone: "UTC" };
    // Include a distinct storm day beyond the earlier cached success fixture.
    const [hailResult, tornadoResult] = await Promise.all([captureHail(utc, 1), captureTornado(utc, 1)]);
    const hailQueries = requests.mock.calls.map(([url]) => url).filter((url) => url.hostname === "mesonet.agron.iastate.edu");
    expect(hailQueries.map((url) => url.searchParams.get("type")).sort()).toEqual(["HAIL", "TORNADO"]);
    expect(hailPoints(hailResult!.body, utc)).toMatchObject({
      source: "NWS Local Storm Reports (Iowa Environmental Mesonet archive)",
      points: [{ time: "2024-04-26T19:54:00.000Z", diameterMm: 63.5, accumulationMm: null }],
    });
    expect(tornadoPoints(tornadoResult!.body, utc)).toMatchObject({
      source: "NWS Local Storm Reports (Iowa Environmental Mesonet archive)",
      points: [{ time: "2024-04-26T19:50:00.000Z", latitude: 40.87, longitude: -96.64 }],
    });
  });

  it("reports double source failure instead of claiming a zero count", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );
    await expect(captureHail({ ...q, date: "2024-05-01" })).rejects.toThrow("mesonet.agron.iastate.edu returned 503");
  });
});

// Provider parsing uses HTTP fixtures; PostgreSQL storage has its own integration tests.
vi.mock("../weather/provider-archive.js", () => ({
  providerDatabase: () => ({}),
  getArchivedProviderResponse: () => Promise.resolve(null),
  saveProviderResponse: (_db: unknown, _url: URL, payload: unknown) => Promise.resolve(payload),
}));
