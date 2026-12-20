/** Hosted calendar persistence, scoped by the dashboard’s selected profile. */
import { randomUUID } from "node:crypto";
import type { Database } from "../storage/database.js";
import { personalOwner } from "../storage/personal-scope.js";
import { calendarListLimit, parseCalendarEvent, parseCalendarEventDeletion, upcomingCalendarEvents, type CalendarEvent } from "./calendar-domain.js";

export async function listCalendarEvents(db: Database, now = new Date()) {
  const { rows } = await db.pool.query<{ event: CalendarEvent }>(
    "(SELECT event FROM personal_calendar_events WHERE owner_id=$1 AND starts_at >= $2 AND NOT (event ? 'repeat') ORDER BY starts_at,id LIMIT $3) UNION ALL (SELECT event FROM personal_calendar_events WHERE owner_id=$1 AND event ? 'repeat')",
    [personalOwner(), now, calendarListLimit],
  );
  return { events: upcomingCalendarEvents(rows.map(row => row.event), now) };
}
export async function saveCalendarEvent(db: Database, input: unknown) {
  const event = parseCalendarEvent(input, randomUUID());
  await db.pool.query("INSERT INTO personal_calendar_events(owner_id,id,starts_at,event) VALUES ($1,$2,$3,$4)",
    [personalOwner(), event.id, event.startsAt, event]);
  return { event };
}
export async function deleteCalendarEvent(db: Database, input: unknown) {
  const id = parseCalendarEventDeletion(input);
  const result = await db.pool.query("DELETE FROM personal_calendar_events WHERE owner_id=$1 AND id=$2", [personalOwner(), id]);
  return { deleted: result.rowCount === 1 };
}

