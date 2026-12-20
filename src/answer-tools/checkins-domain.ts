/** Shared validation and recurrence for local and hosted check-ins. */
import { resolveLocalTime } from "../personal-weather/log-domain.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const day = 86_400_000;
type Repeat = "daily" | "weekly";
export interface CheckinRow {
  id: string;
  label: string;
  due_at: Date;
  first_at: Date;
  repeat: Repeat | null;
  timezone: string;
  revision: number;
  completed_at: Date | null;
}
export class CheckinError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function object(input: unknown, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !keys.includes(key)))
    throw new CheckinError("Unexpected check-in fields.");
  return input as Record<string, unknown>;
}
function parseId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new CheckinError("Invalid check-in ID.");
  return value;
}
function instant(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value))
    throw new CheckinError("A check-in needs a UTC date and time.");
  const result = new Date(value);
  if (!Number.isFinite(+result) || result.toISOString() !== (value.includes(".") ? value : value.replace("Z", ".000Z")))
    throw new CheckinError("A check-in needs a valid date and time.");
  return result;
}
function format(timezone: string) {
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
}
export function checkinOutput(row: CheckinRow, now: Date) {
  return {
    id: row.id,
    label: row.label,
    dueAt: row.due_at.toISOString(),
    timezone: row.timezone,
    ...(row.repeat ? { repeat: row.repeat } : {}),
    status: row.due_at <= now ? "due" : "upcoming",
  };
}

/** Keep local time on daily/weekly repeats. In a DST gap, choose the same minutes after the jump;
 * in an overlap, use the first occurrence. Skip missed periods only on explicit completion. */
export function nextCheckinDate(first: Date, now: Date, repeat: Repeat, timezone: string) {
  const fmt = format(timezone);
  const wall = (n: number) => Date.parse(fmt.format(n).replace(" ", "T") + "Z");
  const base = wall(+first),
    current = wall(+now),
    period = (repeat === "daily" ? 1 : 7) * day;
  let n = Math.max(1, Math.floor((current - base) / period));
  for (let i = 0; i < 4; i++, n++) {
    const nominal = base + n * period;
    const offsets = new Set([-2, -1, 0, 1, 2].map((offset) => wall(nominal + offset * day) - (nominal + offset * day)));
    const choices = [...offsets].map((offset) => nominal - offset);
    const exact = choices.filter((at) => wall(at) === nominal).sort((a, b) => a - b);
    const late = choices.filter((at) => wall(at) > nominal).sort((a, b) => wall(a) - wall(b));
    const at = exact[0] ?? late[0];
    if (at !== undefined && at > +now) return new Date(at + first.getUTCMilliseconds());
  }
  throw new Error("Could not calculate next check-in.");
}

export function parseCheckin(input: unknown) {
  const data = object(input, ["id", "label", "dueAt", "repeat", "timezone"]);
  const id = parseId(data.id),
    dueAt = instant(data.dueAt),
    repeat = data.repeat ?? null;
  const label = typeof data.label === "string" ? data.label.trim() : "",
    timezone = data.timezone ?? "UTC";
  if (!label || label.length > 160 || /[\u0000-\u001f\u007f]/.test(label))
    throw new CheckinError("Enter a short one-line check-in prompt.");
  if (repeat !== null && repeat !== "daily" && repeat !== "weekly") throw new CheckinError("Choose daily or weekly repeat.");
  if (typeof timezone !== "string" || timezone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone))
    throw new CheckinError("Choose a valid IANA time zone.");
  try {
    format(timezone);
  } catch {
    throw new CheckinError("Choose a valid IANA time zone.");
  }
  return { id, label, dueAt, repeat: repeat as Repeat | null, timezone };
}
export function parseFinishCheckin(input: unknown) {
  const data = object(input, ["id", "dueAt"]);
  const id = parseId(data.id),
    dueAt = instant(data.dueAt);
  return { id, dueAt };
}
export function parseCheckinFromLocalTime(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CheckinError("Enter a check-in.");
  const { localTime, timezone, ...rest } = Object.fromEntries(Object.entries(input));
  if (typeof timezone !== "string" || timezone.length > 64) throw new CheckinError("Choose a valid time zone.");
  try { format(timezone); } catch { throw new CheckinError("Choose a valid time zone."); }
  return { ...rest, timezone, dueAt: resolveLocalTime(localTime, timezone) };
}
export function checkinMatches(previous: CheckinRow, next: ReturnType<typeof parseCheckin>) {
  if (previous.label !== next.label || +previous.first_at !== +next.dueAt || previous.repeat !== next.repeat || previous.timezone !== next.timezone)
    throw new CheckinError("This check-in ID already refers to a different prompt.", 409);
}
export function checkCheckinDate(dueAt: Date, now: Date) {
  if (+dueAt < +now || +dueAt > +now + 730 * day) throw new CheckinError("Choose a time between now and two years from now.");
}
export function finishCheckinChange(row: CheckinRow, dueAt: Date, now: Date): CheckinRow | null {
  if (row.completed_at || +row.due_at !== +dueAt) return null;
  const next = row.repeat ? nextCheckinDate(row.first_at, new Date(Math.max(+now, +row.due_at)), row.repeat, row.timezone) : null;
  return { ...row, due_at: next ?? row.due_at, completed_at: next ? null : now, revision: row.revision + 1 };
}
