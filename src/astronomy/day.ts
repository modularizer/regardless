/** Civil-time ephemeris. Outputs are calculated, never sensor observations. */
import { shiftDay, validDay } from "../weather/model.js";

export const astronomyVersion = "solar-meeus-lunar-schlyter-v2";
const rad = Math.PI / 180,
  minute = 60_000,
  hour = 60 * minute;
const sin = (x: number) => Math.sin(x * rad),
  cos = (x: number) => Math.cos(x * rad);
const wrap = (x: number) => ((x % 360) + 360) % 360;
const clamp = (x: number) => Math.max(-1, Math.min(1, x));
const phases = [
  "new-moon",
  "waxing-crescent",
  "first-quarter",
  "waxing-gibbous",
  "full-moon",
  "waning-gibbous",
  "last-quarter",
  "waning-crescent",
] as const;
export interface AstronomyQuery {
  latitude: number;
  longitude: number;
  timezone: string;
  date: string;
}
export interface AstronomyDay extends AstronomyQuery {
  kind: "calculated";
  algorithmVersion: typeof astronomyVersion;
  sunriseAt: string | null;
  sunsetAt: string | null;
  civilDawnAt: string | null;
  civilDuskAt: string | null;
  dayStartAt: string;
  dayEndAt: string;
  sunUpAtStart: boolean;
  civilLightAtStart: boolean;
  moonriseAt: string | null;
  moonsetAt: string | null;
  sunState: "normal" | "polar-day" | "polar-night" | "partial";
  moon: { phase: (typeof phases)[number]; illuminationFraction: number; at: string; phaseAngleDegrees: number };
  notices: string[];
}
export class AstronomyInputError extends Error {
  readonly status = 400;
}
export const validAstronomyDate = (date: string) => validDay(date) && date >= "1900-01-01" && date <= "2100-12-31";

function makeClock(timezone: string) {
  if (typeof timezone !== "string" || !/^[A-Za-z][A-Za-z0-9_+\/-]{0,63}$/.test(timezone)) {
    throw new AstronomyInputError("Choose a valid IANA time zone.");
  }
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new AstronomyInputError("Choose a valid IANA time zone.");
  }
}

export function normalizeAstronomyQuery(q: AstronomyQuery): AstronomyQuery {
  const { latitude, longitude, date, timezone } = q;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new AstronomyInputError("Choose valid coordinates.");
  }
  if (typeof date !== "string" || !validAstronomyDate(date)) throw new AstronomyInputError("Choose a date from 1900 through 2100.");
  makeClock(timezone);
  const place = (n: number) => Math.round(n * 10000) / 10000 || 0;
  return { latitude: place(latitude), longitude: place(longitude), timezone, date };
}

/** Find UTC for a civil boundary, including midnight offset jumps, rather than adding 24 hours. */
function civilClock(wall: (utc: number) => string, date: string, time: "00:00:00" | "12:00:00") {
  const target = date + " " + time,
    nominal = Date.parse(date + "T" + time + "Z");
  const from = nominal - 36 * hour,
    to = nominal + 36 * hour;
  let prior = from;
  for (let next = from + hour; next <= to; next += hour) {
    if (wall(prior) < target && wall(next) >= target) {
      let lo = prior,
        hi = next;
      while (hi - lo > 1000) {
        const mid = Math.floor((lo + hi) / 2000) * 1000;
        if (wall(mid) < target) lo = mid;
        else hi = mid;
      }
      return hi;
    }
    prior = next;
  }
  throw new AstronomyInputError("Can’t resolve the selected date in this time zone.");
}

/** Meeus/NOAA GML solar position terms, with the customary -0.833° apparent horizon. */
export function solarAltitude(utc: number, latitude: number, longitude: number) {
  const t = (utc / 86_400_000 + 2440587.5 - 2451545) / 36525;
  const l = wrap(280.46646 + t * (36000.76983 + 0.0003032 * t));
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center = sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289;
  const node = 125.04 - 1934.136 * t;
  const apparentLongitude = l + center - 0.00569 - 0.00478 * sin(node);
  const obliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - 0.001813 * t))) / 60) / 60 + 0.00256 * cos(node);
  const declination = Math.asin(sin(obliquity) * sin(apparentLongitude));
  const y = Math.tan((obliquity * rad) / 2) ** 2;
  const equation =
    (4 / rad) * (y * sin(2 * l) - 2 * e * sin(m) + 4 * e * y * sin(m) * cos(2 * l) - 0.5 * y * y * sin(4 * l) - 1.25 * e * e * sin(2 * m));
  const utcMinutes = (((utc / minute) % 1440) + 1440) % 1440;
  const angle = (utcMinutes + equation + 4 * longitude) / 4 - 180;
  return Math.asin(clamp(sin(latitude) * Math.sin(declination) + cos(latitude) * Math.cos(declination) * cos(angle))) / rad;
}

function horizonCrossings(q: AstronomyQuery, from: number, to: number, wall: (utc: number) => string, height: (utc: number) => number) {
  // Probe beyond both local boundaries; a near-polar extremum can sit just inside either boundary.
  const sample = 20 * minute,
    coarse: number[] = [];
  for (let t = from - sample; t <= to + 2 * sample; t += sample) coarse.push(t);
  // Add the true extrema between samples so even a very short polar rise/set window is not missed.
  const extrema = coarse.slice(1, -1).flatMap((t, i) => {
    const y = height(t),
      prev = height(t - sample),
      next = height(t + sample);
    const sign = y >= prev && y >= next ? 1 : y <= prev && y <= next ? -1 : 0;
    if (!sign) return [];
    let lo = coarse[i]!,
      hi = t + sample;
    while (hi - lo > 1000) {
      const a = lo + (hi - lo) / 3,
        b = hi - (hi - lo) / 3;
      if (height(a) * sign < height(b) * sign) lo = a;
      else hi = b;
    }
    return [(lo + hi) / 2];
  });
  const sorted = [...coarse, ...extrema].sort((a, b) => a - b);
  let riseAt: string | null = null,
    setAt: string | null = null;
  for (let i = 1; i < sorted.length; i++) {
    let lo = sorted[i - 1]!,
      hi = sorted[i]!;
    const rise = height(lo) < 0;
    if (rise === height(hi) < 0) continue;
    while (hi - lo > 1000) {
      const mid = (lo + hi) / 2;
      if (height(mid) < 0 === rise) lo = mid;
      else hi = mid;
    }
    const at = Math.round((lo + hi) / 2000) * 1000;
    if (!wall(at).startsWith(q.date + " ")) continue;
    if (rise) riseAt ??= new Date(at).toISOString();
    else setAt ??= new Date(at).toISOString();
  }
  return { riseAt, setAt, above: height((from + to) / 2) >= 0 };
}
function ellipticOrbit(mean: number, eccentricity: number) {
  const m = wrap(mean) * rad;
  let e = m;
  for (let i = 0; i < 5; i++) e -= (e - eccentricity * Math.sin(e) - m) / (1 - eccentricity * Math.cos(e));
  const x = Math.cos(e) - eccentricity,
    y = Math.sqrt(1 - eccentricity ** 2) * Math.sin(e);
  return { longitude: Math.atan2(y, x) / rad, distance: Math.hypot(x, y) };
}

/** Schlyter low-precision orbital elements and main lunar perturbations (geocentric). */
function lunarOrbitAt(utc: number) {
  const d = utc / 86_400_000 + 2440587.5 - 2451543.5;
  const ms = wrap(356.047 + 0.9856002585 * d),
    ws = 282.9404 + 4.70935e-5 * d;
  const sun = ellipticOrbit(ms, 0.016709 - 1.151e-9 * d);
  const sunLon = sun.longitude + ws;
  const mm = wrap(115.3654 + 13.0649929509 * d),
    wm = 318.0634 + 0.1643573223 * d;
  const n = 125.1228 - 0.0529538083 * d,
    inclination = 5.1454;
  const moon = ellipticOrbit(mm, 0.0549),
    orbitalLon = moon.longitude + wm,
    f = mm + wm;
  const elongationMean = f + n - (ms + ws);
  const D = elongationMean;
  const moonLon =
    n +
    Math.atan2(sin(orbitalLon) * cos(inclination), cos(orbitalLon)) / rad -
    1.274 * sin(mm - 2 * D) +
    0.658 * sin(2 * D) -
    0.186 * sin(ms) -
    0.059 * sin(2 * mm - 2 * D) -
    0.057 * sin(mm - 2 * D + ms) +
    0.053 * sin(mm + 2 * D) +
    0.046 * sin(2 * D - ms) +
    0.041 * sin(mm - ms) -
    0.035 * sin(D) -
    0.031 * sin(mm + ms) -
    0.015 * sin(2 * f - 2 * D) +
    0.011 * sin(mm - 4 * D);
  const moonLat =
    Math.asin(sin(orbitalLon) * sin(inclination)) / rad -
    0.173 * sin(f - 2 * D) -
    0.055 * sin(mm - f - 2 * D) -
    0.046 * sin(mm + f - 2 * D) +
    0.033 * sin(f + 2 * D) +
    0.017 * sin(2 * mm + f);
  const phaseAngleDegrees = wrap(moonLon - sunLon);
  const elongation = Math.acos(clamp(cos(phaseAngleDegrees) * cos(moonLat)));
  const moonEarthRadii = moon.distance * 60.2666 - 0.58 * cos(mm - 2 * D) - 0.46 * cos(2 * D);
  return { moonLon, moonLat, moonEarthRadii, elongation, phaseAngleDegrees, sunDistance: sun.distance };
}

function lunarAt(utc: number): AstronomyDay["moon"] {
  const { phaseAngleDegrees, elongation, moonEarthRadii, sunDistance } = lunarOrbitAt(utc);
  const sunEarthRadii = sunDistance * 23454.8;
  const angle = Math.atan2(sunEarthRadii * Math.sin(elongation), moonEarthRadii - sunEarthRadii * Math.cos(elongation));
  return {
    phase: phases[Math.round(phaseAngleDegrees / 45) % 8]!,
    phaseAngleDegrees,
    illuminationFraction: (1 + Math.cos(angle)) / 2,
    at: new Date(utc).toISOString(),
  };
}

/** Geocentric Moon altitude relative to the USNO apparent upper-limb horizon. */
function lunarHorizon(utc: number, latitude: number, longitude: number) {
  const { moonLon, moonLat, moonEarthRadii } = lunarOrbitAt(utc);
  const j2000 = utc / 86_400_000 - 10957.5;
  const t = j2000 / 36525;
  const obliquity = 23.4393 - 3.563e-7 * (j2000 + 1.5);
  const x = cos(moonLon) * cos(moonLat);
  const y = sin(moonLon) * cos(moonLat) * cos(obliquity) - sin(moonLat) * sin(obliquity);
  const z = sin(moonLon) * cos(moonLat) * sin(obliquity) + sin(moonLat) * cos(obliquity);
  const rightAscension = Math.atan2(y, x) / rad;
  const declination = Math.asin(clamp(z));
  const sidereal = wrap(280.46061837 + 360.98564736629 * j2000 + 0.000387933 * t * t - t ** 3 / 38710000 + longitude);
  const altitude =
    Math.asin(clamp(sin(latitude) * Math.sin(declination) + cos(latitude) * Math.cos(declination) * cos(sidereal - rightAscension))) / rad;
  const parallax = Math.asin(1 / moonEarthRadii) / rad;
  const semidiameter = Math.asin(0.2725 / moonEarthRadii) / rad;
  // Z = 90°34′ + semidiameter - horizontal parallax (USNO Astronomical Almanac).
  return altitude - parallax + semidiameter + 34 / 60;
}

/** UTC bounds for an entire civil day, including offset shifts and skipped dates. */
export function astronomyDayBounds(date: string, timezone: string) {
  if (!validAstronomyDate(date)) throw new AstronomyInputError("Choose a date from 1900 through 2100.");
  const clock = makeClock(timezone),
    wall = (t: number) => clock.format(t);
  const from = civilClock(wall, date, "00:00:00");
  if (!wall(from).startsWith(date + " ")) throw new AstronomyInputError("This local date did not exist in that time zone.");
  return { from, to: civilClock(wall, shiftDay(date, 1), "00:00:00"), wall };
}

function wallDayFraction(stamp: string) {
  const time = stamp.split(" ")[1] ?? "00:00:00";
  const [h = 0, m = 0, s = 0] = time.split(":").map(Number);
  return (h * 3600 + m * 60 + s) / 86400;
}

function fullMoonBetween(before: number, after: number) {
  while (after - before > 1000) {
    const mid = (before + after) / 2;
    if (lunarOrbitAt(mid).phaseAngleDegrees < 180) before = mid;
    else after = mid;
  }
  return Math.round((before + after) / 2000) * 1000;
}

function lastFullMoon(utc: number): number | null {
  let beforeAngle = lunarOrbitAt(utc).phaseAngleDegrees;
  for (let days = 1; days <= 32; days++) {
    const at = utc - days * 24 * hour;
    const angle = lunarOrbitAt(at).phaseAngleDegrees;
    if (angle < 180 && beforeAngle >= 180) return fullMoonBetween(at, at + 24 * hour);
    beforeAngle = angle;
  }
  return null;
}

/** Compact samples for interpolation at the Moon's actual horizontal position. */
type MoonPhaseSample = readonly [wallFraction: number, utc: number, phaseAngleDegrees: number, illuminationFraction: number, lastFullAt: number | null];
function sampledMoonPhases(bounds: ReturnType<typeof astronomyDayBounds>): MoonPhaseSample[] {
  const { from, to, wall } = bounds;
  const samples = new Map<number, MoonPhaseSample>();
  let lastFull = lastFullMoon(from);
  let prior = from, priorAngle = lunarOrbitAt(from).phaseAngleDegrees;
  for (let t = from; ; t = Math.min(t + hour, to)) {
    const { phaseAngleDegrees, illuminationFraction } = lunarAt(t);
    if (priorAngle < 180 && phaseAngleDegrees >= 180) lastFull = fullMoonBetween(prior, t);
    const x = t === to ? 1 : wallDayFraction(wall(t));
    samples.set(x, [x, t, phaseAngleDegrees, illuminationFraction, lastFull]);
    prior = t;
    priorAngle = phaseAngleDegrees;
    if (t === to) break;
  }
  return [...samples.values()].sort((a, b) => a[0] - b[0]);
}

/** Convert horizon crossings to 0–1 local wall-clock intervals for the illustrated timeline. */
function horizonWindows(q: AstronomyQuery, bounds: ReturnType<typeof astronomyDayBounds>, height: (utc: number) => number) {
  const { from, to, wall } = bounds;
  const { riseAt, setAt } = horizonCrossings(q, from, to, wall, height);

  const events = [
    ...(riseAt ? [{ at: wallDayFraction(wall(Date.parse(riseAt))), rising: true }] : []),
    ...(setAt ? [{ at: wallDayFraction(wall(Date.parse(setAt))), rising: false }] : []),
  ].sort((a, b) => a.at - b.at);
  let start = height(from + 1000) > 0 ? 0 : null;
  const windows: Array<{ from: number; to: number }> = [];
  for (const { at, rising } of events) {
    if (rising) start = at;
    else {
      if (start !== null && at > start) windows.push({ from: start, to: at });
      start = null;
    }
  }
  if (start !== null && start < 1) windows.push({ from: start, to: 1 });
  return windows;
}

export function daylightWindows(query: AstronomyQuery) {
  const q = normalizeAstronomyQuery(query);
  return horizonWindows(q, astronomyDayBounds(q.date, q.timezone), (utc) => solarAltitude(utc, q.latitude, q.longitude) + 0.833);
}

export function forecastSkyLight(query: AstronomyQuery) {
  const q = normalizeAstronomyQuery(query);
  const bounds = astronomyDayBounds(q.date, q.timezone);
  const daylight = horizonWindows(q, bounds, (utc) => solarAltitude(utc, q.latitude, q.longitude) + 0.833);
  const litMoon = horizonWindows(q, bounds, (utc) => lunarHorizon(utc, q.latitude, q.longitude));
  const { phaseAngleDegrees, illuminationFraction } = lunarAt(civilClock(bounds.wall, q.date, "12:00:00"));
  return {
    daylight,
    moonlight: litMoon.map((window) => ({ ...window, phaseAngleDegrees, illuminationFraction })),
    moonPhases: litMoon.length ? sampledMoonPhases(bounds) : [],
  };
}

export function calculateAstronomyDay(query: AstronomyQuery): AstronomyDay {
  const q = normalizeAstronomyQuery(query),
    { from, to, wall } = astronomyDayBounds(q.date, q.timezone);
  const noon = civilClock(wall, q.date, "12:00:00");
  const localSample = noon < to ? noon : (from + to) / 2;
  const altitude = (utc: number) => solarAltitude(utc, q.latitude, q.longitude);
  const sun = horizonCrossings(q, from, to, wall, (utc) => altitude(utc) + 0.833);
  // Civil twilight crosses when the Sun’s center is six degrees below a level horizon.
  const civil = horizonCrossings(q, from, to, wall, (utc) => altitude(utc) + 6);
  const moon = horizonCrossings(q, from, to, wall, (utc) => lunarHorizon(utc, q.latitude, q.longitude));
  const sunState = sun.riseAt && sun.setAt ? "normal" : sun.riseAt || sun.setAt ? "partial" : sun.above ? "polar-day" : "polar-night";
  return {
    ...q,
    kind: "calculated",
    algorithmVersion: astronomyVersion,
    sunriseAt: sun.riseAt,
    sunsetAt: sun.setAt,
    civilDawnAt: civil.riseAt,
    civilDuskAt: civil.setAt,
    dayStartAt: new Date(from).toISOString(),
    dayEndAt: new Date(to).toISOString(),
    sunUpAtStart: altitude(from + 1000) >= -0.833,
    civilLightAtStart: altitude(from + 1000) >= -6,
    sunState,
    moonriseAt: moon.riseAt,
    moonsetAt: moon.setAt,
    moon: lunarAt(localSample),
    notices: [
      "Estimated for a level horizon with standard refraction; terrain, clouds and local atmospheric conditions are not included.",
      "Moon phase is the nearest of eight labels at local noon; illumination is geocentric, not observed. Not an exact primary-phase time.",
    ],
  };
}
