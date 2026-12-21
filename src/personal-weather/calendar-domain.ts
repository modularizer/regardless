/** Venue-local calendar events shared by hosted and browser storage. */
import { resolveLocalTime } from "./log-domain.js";

export const calendarListLimit = 200;
export type CalendarPlace = { name: string; region?: string; latitude: number; longitude: number; timezone: string };
export type CalendarRepeat = { frequency: "daily" | "weekly" | "monthly" | "yearly"; weekdays?: number[] };
export type CalendarEvent = {
  id: string; title: string; date: string; time: string; startsAt: string; place: CalendarPlace;
  endTime?: string; endsAt?: string; repeat?: CalendarRepeat;
};
export class CalendarEventError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function object(input: unknown, allowed: readonly string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key)))
    throw new CalendarEventError("Unexpected calendar event fields.");
  return input as Record<string, unknown>;
}
function text(value: unknown, max: number, label: string) {
  const normalized = typeof value === "string" ? value.trim().normalize("NFC") : "";
  if (!normalized || normalized.length > max || /[\u0000-\u001f\u007f]/.test(normalized))
    throw new CalendarEventError("Enter " + label + " (1 to " + max + " characters).");
  return normalized;
}
function coordinate(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > max)
    throw new CalendarEventError("Choose a place with valid coordinates.");
  return Object.is(value, -0) ? 0 : value;
}
export function parseCalendarEvent(input: unknown, id: string): CalendarEvent {
  const row = object(input, ["title", "date", "time", "endTime", "place", "repeat"]);
  const raw = object(row.place, ["name", "region", "latitude", "longitude", "timezone"]);
  const title = text(row.title, 160, "an event title");
  const name = text(raw.name, 200, "a place name");
  const region = raw.region === undefined || raw.region === "" ? undefined : text(raw.region, 200, "a place region");
  const latitude = coordinate(raw.latitude, 90), longitude = coordinate(raw.longitude, 180);
  const { timezone } = raw;
  if (typeof timezone !== "string" || timezone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone))
    throw new CalendarEventError("Choose a valid time zone for the event’s place.");
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); }
  catch { throw new CalendarEventError("Choose a valid time zone for the event’s place."); }
  const { date, time } = row;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "1900-01-01" || date > "2199-12-31" ||
      typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new CalendarEventError("Enter a valid date and time at the event’s place.");
  let startsAt: string;
  try { startsAt = resolveLocalTime(date + "T" + time, timezone); }
  catch (error) { throw new CalendarEventError(error instanceof Error ? error.message : "Enter a valid date and time."); }
  let endsAt: string | undefined;
  const { endTime } = row;
  if (endTime !== undefined) {
    if (typeof endTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime) || endTime <= time)
      throw new CalendarEventError("Choose an end time after the start on the same day.");
    try { endsAt = resolveLocalTime(date + "T" + endTime, timezone); }
    catch (error) { throw new CalendarEventError(error instanceof Error ? error.message : "Enter a valid end time."); }
  }
  const repeat = parseRepeat(row.repeat);
  return {
    id, title, date, time, startsAt, place: { name, ...(region === undefined ? {} : { region }), latitude, longitude, timezone },
    ...(typeof endTime === "string" && endsAt !== undefined ? { endTime, endsAt } : {}),
    ...(repeat === undefined ? {} : { repeat }),
  };
}
export function parseCalendarEventDeletion(input: unknown): string {
  const { id } = object(input, ["id"]);
  if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw new CalendarEventError("Choose a valid event to delete.");
  return id;
}

function parseRepeat(value: unknown): CalendarRepeat | undefined {
  if (value === undefined) return undefined;
  const { frequency, weekdays } = object(value, ["frequency", "weekdays"]);
  if (frequency !== "daily" && frequency !== "weekly" && frequency !== "monthly" && frequency !== "yearly")
    throw new CalendarEventError("Choose a supported repeat.");
  if (weekdays === undefined) return { frequency };
  if (frequency !== "weekly" || !Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 ||
      !weekdays.every((day): day is number => typeof day === "number" && Number.isInteger(day) && day >= 0 && day <= 6))
    throw new CalendarEventError("Choose valid days for a weekly repeat.");
  return { frequency, weekdays: [...new Set<number>(weekdays)].sort((a,b) => a - b) };
}
const dayMs = 86_400_000;
function localDay(at: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at);
  const part = (kind: string) => parts.find(p => p.type === kind)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

/** Look for the next actual wall time without silently moving events on DST or invalid dates. */
export function nextCalendarOccurrence(event: CalendarEvent, now: Date): CalendarEvent | null {
  const threshold = now.toISOString();
  if (event.startsAt >= threshold) return event;
  if (!event.repeat) return null;
  const start = Date.parse(event.date + "T00:00:00Z");
  const venueToday = localDay(now, event.place.timezone);
  const first = Date.parse((venueToday > event.date ? venueToday : event.date) + "T00:00:00Z");
  const { frequency } = event.repeat;
  const weekdays = event.repeat.weekdays ?? [new Date(start).getUTCDay()];
  // Include the eight-year leap-day gap around a Gregorian century.
  for (let n = 0; n < (frequency === "yearly" ? 8 * 366 + 1 : 180); n++) {
    const at = new Date(first + n * dayMs);
    const date = at.toISOString().slice(0, 10);
    if (frequency === "weekly" && !weekdays.includes(at.getUTCDay())) continue;
    if (frequency === "monthly" && date.slice(8) !== event.date.slice(8)) continue;
    if (frequency === "yearly" && date.slice(5) !== event.date.slice(5)) continue;
    try {
      const startsAt = resolveLocalTime(date + "T" + event.time, event.place.timezone);
      if (startsAt < threshold) continue;
      const endsAt = event.endTime === undefined ? undefined : resolveLocalTime(date + "T" + event.endTime, event.place.timezone);
      return { ...event, date, startsAt, ...(endsAt !== undefined ? { endsAt } : {}) };
    } catch {
      // A nonexistent or ambiguous future occurrence is skipped, not shifted without consent.
      continue;
    }
  }
  return null;
}
/** Expand each series through 14 calendar days at its venue, then order by actual UTC time.
 * A sparse series still contributes its first subsequent date; rows are not written for repeats.
 * Occurrence identity is id + startsAt. Deletion uses the stable series id.
 */
function upcomingOccurrences(event: CalendarEvent, now: Date): CalendarEvent[] {
  const first = nextCalendarOccurrence(event, now);
  if (!first) return [];
  if (!event.repeat) return [first];
  const today = localDay(now, event.place.timezone);
  const endDay = new Date(Date.parse(today + "T00:00:00Z") + 13 * dayMs).toISOString().slice(0,10);
  const occurrences = [first];
  let last = first;
  while (occurrences.length < 14 && last.date < endDay) {
    const next = nextCalendarOccurrence(event, new Date(Date.parse(last.startsAt) + 1));
    if (!next || next.date > endDay) break;
    occurrences.push(next);
    last = next;
  }
  return occurrences;
}
export function upcomingCalendarEvents(events: CalendarEvent[], now: Date) {
  return events.flatMap(event => upcomingOccurrences(event, now))
    .sort((a,b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)).slice(0, calendarListLimit);
}

