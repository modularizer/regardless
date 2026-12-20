/** NOAA preliminary storm reports, with Iowa Environmental Mesonet’s NWS archive as fallback. */
import { dateInZone, shiftDay, validDay } from "../weather/model.js";
import { getSource, sourceURL } from "../weather/upstream.js";

type Query = { latitude: number; longitude: number; date: string; timezone: string };
type Kind = "hail" | "torn";
type Packet = { date: string; csv: string };
type Capture<I extends string> = { id: I; body: string; retrievedAt: string; first: string; last: string };
type Report = { time: string; latitude: number; longitude: number; details: string; magnitude: string; row: string };
export type HailPoint = { time: string; diameterMm: number | null; accumulationMm: number | null; details: string };
export type TornadoPoint = Omit<Report, "magnitude" | "row">;

const spcSource = "NOAA SPC preliminary storm reports";
const iemSource = "NWS Local Storm Reports (Iowa Environmental Mesonet archive)";
const radiusKm = 50;
const rad = Math.PI / 180;
const headers = {
  hail: "Time,Size,Location,County,State,Lat,Lon,Comments",
  torn: "Time,F_Scale,Location,County,State,Lat,Lon,Comments",
};

function reports(packet: Packet, kind: Kind): Report[] {
  const [header, ...rows] = packet.csv.trim().split(/\r?\n/);
  if (header?.toLowerCase() !== headers[kind].toLowerCase()) throw new Error("Unexpected NOAA SPC storm report CSV");
  const result: Report[] = [];
  for (const row of rows) {
    // SPC comments are the final field and may contain commas. Honor quoted names and doubled quotes.
    const fields =
      /^(\d{4}),([^,]*),("(?:[^"]|"")*"|[^,]*),("(?:[^"]|"")*"|[^,]*),([A-Z]{2}),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.*)$/.exec(row);
    if (!fields) continue;
    const [, clock, magnitude, rawLocation, , state, rawLat, rawLon, comment] = fields;
    const hour = Number(clock!.slice(0, 2)),
      minute = Number(clock!.slice(2));
    const latitude = Number(rawLat),
      longitude = Number(rawLon);
    if (hour >= 24 || minute >= 60 || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) continue;
    // The date in the URL identifies the SPC storm day, not the calendar day of an overnight report.
    const day = hour < 12 ? shiftDay(packet.date, 1) : packet.date;
    const time = new Date(`${day}T${clock!.slice(0, 2)}:${clock!.slice(2)}:00Z`).toISOString();
    const unquote = (value: string) => (value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    const details = [`${unquote(rawLocation!).trim()}, ${state}`, unquote(comment!).trim()].filter(Boolean).join(" · ").slice(0, 600);
    result.push({ time, latitude, longitude, details, magnitude: magnitude!.trim(), row });
  }
  return result;
}

function iemReports(csv: string, kind: Kind): Report[] {
  // CSV fields can contain commas and doubled quotes. The IEM archive records UTC,
  // and its hail magnitudes are expressed in inches (SPC uses hundredths of inches).
  const tokenize = (line: string): string[] =>
    [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((match) => {
      const field = match[1] ?? "";
      return (field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field).trim();
    });
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const names = tokenize(header ?? "").map((s) => s.toUpperCase());
  const required = ["VALID", "LAT", "LON", "MAG", "TYPETEXT", "CITY", "STATE", "REMARK"];
  if (!required.every((name) => names.includes(name))) throw new Error("Unexpected IEM local storm report CSV");
  const index = Object.fromEntries(required.map((name) => [name, names.indexOf(name)]));
  return rows.flatMap((row) => {
    const fields = tokenize(row);
    if (fields.length !== names.length) return [];
    const get = (name: string) => fields[index[name]!] ?? "";
    const type = get("TYPETEXT").toUpperCase();
    if (type !== (kind === "hail" ? "HAIL" : "TORNADO")) return [];
    const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(get("VALID"));
    const valid = compact ? `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}Z` : get("VALID");
    const stamp = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|\+00(?::?00)?)?$/.exec(valid);
    if (!stamp || !validDay(stamp[1]!) || Number(stamp[2]) >= 24 || Number(stamp[3]) >= 60 || Number(stamp[4] ?? 0) >= 60) return [];
    const time = new Date(`${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4] ?? "00"}Z`).toISOString();
    const rawLat = get("LAT"),
      rawLon = get("LON");
    const latitude = Number(rawLat),
      longitude = Number(rawLon);
    if (
      !rawLat ||
      !rawLon ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0)
    )
      return [];
    const inches = get("MAG");
    const magnitude = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(inches) && Number(inches) < 9.99 ? String(Math.round(Number(inches) * 100)) : "";
    const details = [[get("CITY"), get("STATE")].filter(Boolean).join(", "), get("REMARK")].filter(Boolean).join(" · ").slice(0, 600);
    return [{ time, latitude, longitude, magnitude, details, row }];
  });
}

function nearby(point: Report, q: Query) {
  const a =
    Math.sin(((point.latitude - q.latitude) * rad) / 2) ** 2 +
    Math.cos(point.latitude * rad) * Math.cos(q.latitude * rad) * Math.sin(((point.longitude - q.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a))) <= radiusKm;
}

function isPacket(value: unknown): value is Packet {
  if (!value || typeof value !== "object" || !("date" in value) || !("csv" in value)) return false;
  return typeof value.date === "string" && validDay(value.date) && typeof value.csv === "string";
}

function points(body: string, q: Query, kind: Kind) {
  const archive: unknown = JSON.parse(body);
  let source: string, parsed: Report[];
  if (Array.isArray(archive) && archive.every(isPacket)) {
    source = spcSource;
    parsed = archive.flatMap((packet) => reports(packet, kind));
  } else if (
    archive !== null &&
    typeof archive === "object" &&
    "provider" in archive &&
    archive.provider === "iem" &&
    "csv" in archive &&
    typeof archive.csv === "string"
  ) {
    source = iemSource;
    parsed = iemReports(archive.csv, kind);
  } else {
    throw new Error("Unexpected local storm report archive");
  }
  const dedup = new Map<string, Report>();
  for (const p of parsed) {
    if (!nearby(p, q) || dateInZone(p.time, q.timezone) !== q.date) continue;
    dedup.set([p.time, p.latitude, p.longitude, p.magnitude, p.details].join("\0"), p);
  }
  return { source, points: [...dedup.values()].sort((a, b) => a.time.localeCompare(b.time)) };
}

export function hailPoints(body: string, q: Query): { source: string; points: HailPoint[] } {
  const series = points(body, q, "hail");
  return {
    source: series.source,
    points: series.points.map((p) => ({
      time: p.time,
      details: p.details,
      diameterMm:
        /^\d{1,3}$/.test(p.magnitude) && Number(p.magnitude) > 0 && p.magnitude !== "999"
          ? Math.round(Number(p.magnitude) * 25.4) / 100
          : null,
      // SPC size is hailstone diameter, never ground depth. Do not extract guessed depth from free text.
      accumulationMm: null,
    })),
  };
}

export function tornadoPoints(body: string, q: Query): { source: string; points: TornadoPoint[] } {
  const series = points(body, q, "torn");
  return {
    source: series.source,
    points: series.points.map(({ time, latitude, longitude, details }) => ({ time, latitude, longitude, details })),
  };
}

async function capture<I extends string>(q: Query, kind: Kind, id: I, horizon = 0): Promise<Capture<I> | null> {
  const now = new Date();
  if (
    !validDay(q.date) ||
    q.date > dateInZone(now, q.timezone) ||
    !Number.isFinite(q.latitude) ||
    !Number.isFinite(q.longitude) ||
    Math.abs(q.latitude) > 90 ||
    Math.abs(q.longitude) > 180
  )
    return null;
  const first = q.date;
  const last = [shiftDay(first, horizon >= 1 ? 1 : 0), dateInZone(now, q.timezone)].sort()[0]!;
  const requests = [];
  for (let date = shiftDay(first, -2); date <= shiftDay(last, 1); date = shiftDay(date, 1)) {
    const start = new Date(`${date}T12:00:00Z`);
    const end = new Date(start.valueOf() + 86_400_000 - 1);
    if (start > now || dateInZone(start, q.timezone) > last || dateInZone(end, q.timezone) < first) continue;
    requests.push(
      (async () => {
        const data = await getSource(
          new URL(`https://www.spc.noaa.gov/climo/reports/${date.slice(2).replaceAll("-", "")}_rpts_${kind}.csv`),
          end > now ? 15 * 60_000 : 3_600_000,
        );
        const packet = { date, csv: data.body };
        return {
          date,
          retrievedAt: data.retrievedAt,
          reports: reports(packet, kind).filter(
            (p) => nearby(p, q) && dateInZone(p.time, q.timezone) >= first && dateInZone(p.time, q.timezone) <= last,
          ),
        };
      })(),
    );
  }
  const settled = await Promise.allSettled(requests);
  const fetched = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = settled.find((r) => r.status === "rejected");
  if (failed) {
    // Don't mix partially retrieved SPC data with a second archive (may double-count reports).
    const type = kind === "hail" ? "HAIL" : "TORNADO";
    const dy = radiusKm / 110;
    const dx = radiusKm / (110 * Math.max(0.01, Math.cos((Math.abs(q.latitude) + dy) * rad)));
    const url = sourceURL("https://mesonet.agron.iastate.edu/cgi-bin/request/gis/lsr.py", {
      sts: shiftDay(first, -1) + "T00:00Z",
      ets: shiftDay(last, 2) + "T00:00Z",
      type,
      fmt: "csv",
      south: Math.max(-90, q.latitude - dy).toFixed(5),
      north: Math.min(90, q.latitude + dy).toFixed(5),
      west: (Math.abs(q.longitude) + dx > 180 ? -180 : q.longitude - dx).toFixed(5),
      east: (Math.abs(q.longitude) + dx > 180 ? 180 : q.longitude + dx).toFixed(5),
    });
    const response = await getSource(url, 3_600_000);
    const filtered = iemReports(response.body, kind).filter(
      (p) => nearby(p, q) && dateInZone(p.time, q.timezone) >= first && dateInZone(p.time, q.timezone) <= last,
    );
    if (!filtered.length) return null;
    const csv = [response.body.trim().split(/\r?\n/, 1)[0], ...filtered.map((p) => p.row)].join("\n");
    return { id, body: JSON.stringify({ provider: "iem", csv }), retrievedAt: response.retrievedAt, first, last };
  }
  if (!fetched.some((v) => v.reports.length)) return null;
  const body = JSON.stringify(
    fetched
      .filter((v) => v.reports.length)
      .map((v) => ({
        date: v.date,
        csv: [headers[kind], ...v.reports.map((p) => p.row)].join("\n"),
      })),
  );
  const retrievedAt = fetched
    .map((v) => v.retrievedAt)
    .sort()
    .at(-1)!;
  return { id, body, retrievedAt, first, last };
}

export function captureHail(q: Query, horizon?: number) {
  return capture(q, "hail", "noaa-hail-reports", horizon);
}
export function captureTornado(q: Query, horizon?: number) {
  return capture(q, "torn", "spc-tornado-reports", horizon);
}
