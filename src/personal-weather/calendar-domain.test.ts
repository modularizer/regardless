import { expect, test } from "vitest";
import { nextCalendarOccurrence, parseCalendarEvent, parseCalendarEventDeletion, upcomingCalendarEvents } from "./calendar-domain.js";

const id = "8790ea29-2fca-4f11-aa72-ddd0477b2a42";
const event = { title: " Dinner ", date: "2027-07-14", time: "18:30", place: {
  name: "Paris", region: "Île-de-France, France", latitude: 48.86, longitude: 2.35, timezone: "Europe/Paris",
} };

test("keeps the venue-local day and time as well as the real UTC instant", () => {
  expect(parseCalendarEvent(event, id)).toEqual({ ...event, id, title: "Dinner", startsAt: "2027-07-14T16:30:00.000Z" });
  expect(parseCalendarEvent({ ...event, time: "00:30" }, id).startsAt).toBe("2027-07-13T22:30:00.000Z");
});

test("does not silently normalize an invalid date, DST gap, DST overlap, time zone or coordinate", () => {
  expect(() => parseCalendarEvent({ ...event, date: "2027-02-29" }, id)).toThrow(/valid local date/);
  expect(() => parseCalendarEvent({ ...event, date: "2027-03-28", time: "02:30" }, id)).toThrow(/doesn’t exist/);
  expect(() => parseCalendarEvent({ ...event, date: "2027-10-31", time: "02:30" }, id)).toThrow(/twice/);
  expect(() => parseCalendarEvent({ ...event, place: { ...event.place, timezone: "+02:00" } }, id)).toThrow(/time zone/);
  expect(() => parseCalendarEvent({ ...event, place: { ...event.place, longitude: 200 } }, id)).toThrow(/coordinates/);
});

test("does not accept an owner override or a bad deletion id", () => {
  expect(() => parseCalendarEvent({ ...event, owner: "someone-else" }, id)).toThrow(/Unexpected/);
  expect(parseCalendarEventDeletion({ id })).toBe(id);
  expect(() => parseCalendarEventDeletion({ id: "bad" })).toThrow(/valid event/);
});

test("daily and selected weekdays preserve venue wall time and stable id", () => {
  const recurring = parseCalendarEvent({ ...event, date: "2027-03-26", endTime: "21:00", repeat: { frequency: "weekly", weekdays: [1, 5, 1] } }, id);
  expect(nextCalendarOccurrence(recurring, new Date("2027-03-27T00:00Z"))).toMatchObject({
    id, date: "2027-03-29", startsAt: "2027-03-29T16:30:00.000Z", endsAt: "2027-03-29T19:00:00.000Z",
    repeat: { frequency: "weekly", weekdays: [1, 5] },
  });
  const daily = parseCalendarEvent({ ...event, date: "2027-03-27", time: "02:30", repeat: { frequency: "daily" } }, id);
  expect(nextCalendarOccurrence(daily, new Date("2027-03-27T14:00Z"))?.date).toBe("2027-03-29");
});
test("monthly and yearly dates skip missing days, and ranges cannot run backward", () => {
  const monthly = parseCalendarEvent({ ...event, date: "2027-01-31", repeat: { frequency: "monthly" } }, id);
  expect(nextCalendarOccurrence(monthly, new Date("2027-02-01T00:00Z"))?.date).toBe("2027-03-31");
  const yearly = parseCalendarEvent({ ...event, date: "2028-02-29", repeat: { frequency: "yearly" } }, id);
  expect(nextCalendarOccurrence(yearly, new Date("2028-03-01T00:00Z"))?.date).toBe("2032-02-29");
  expect(() => parseCalendarEvent({ ...event, endTime: "09:00" }, id)).toThrow(/after the start/);
  expect(() => parseCalendarEvent({ ...event, repeat: { frequency: "daily", weekdays: [3] } }, id)).toThrow(/weekly repeat/);
});

test("expands per-venue next two weeks, retaining one later item for sparse recurrences", () => {
  const daily = parseCalendarEvent({ ...event, repeat: { frequency: "daily" } }, id);
  expect(upcomingCalendarEvents([daily], new Date("2027-07-14T00:00Z")).map(row => row.date)).toEqual([
    "2027-07-14", "2027-07-15", "2027-07-16", "2027-07-17", "2027-07-18", "2027-07-19", "2027-07-20",
    "2027-07-21", "2027-07-22", "2027-07-23", "2027-07-24", "2027-07-25", "2027-07-26", "2027-07-27",
  ]);
  const yearly = parseCalendarEvent({ ...event, repeat: { frequency: "yearly" } }, id);
  expect(upcomingCalendarEvents([yearly], new Date("2027-07-15T00:00Z")).map(row => row.date)).toEqual(["2028-07-14"]);
});

