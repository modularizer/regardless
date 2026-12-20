import { parseCheckin, parseFinishCheckin, nextCheckinDate, type CheckinRow } from "../answer-tools/checkins-domain.js";
import { parseReportSubmission, type ReportRules } from "../answer-tools/custom-report-domain.js";
import { isReceiptId } from "./archive-sync.js";

export const reportSyncRoute = "/api/sync/v1/custom-reports";
export const checkinSyncRoute = "/api/sync/v1/checkins";
export const reportCheckinWireLimit = 128_000;
export type ReportKind = "report" | "checkin";
export type ReportReplica = ReturnType<typeof parseReportSubmission> & { createdAt: string };
export type ReportCheckinResult = "inserted" | "updated" | "exists" | "retained" | "conflict";

function object(raw: unknown, keys: string[]) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== keys.length ||
      keys.some(key => !Object.hasOwn(raw, key))) throw new Error("Invalid sync record");
  return raw as Record<string, unknown>;
}
function timestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) throw new Error("Invalid timestamp");
  const date = new Date(value);
  if (!Number.isFinite(+date) || date.toISOString() !== value) throw new Error("Invalid timestamp");
  return date;
}
export function decodeReportReplica(raw: unknown, rules: ReportRules): ReportReplica {
  const data = object(raw, ["version","id","spec","values","createdAt"]);
  if (data.version !== 1) throw new Error("Unknown report version");
  return { ...parseReportSubmission({ id: data.id, spec: data.spec, values: data.values }, rules),
    createdAt: timestamp(data.createdAt).toISOString() };
}
export function encodeCheckin(row: CheckinRow) {
  return { version: 1, id: row.id, label: row.label, timezone: row.timezone, repeat: row.repeat,
    firstAt: row.first_at.toISOString(), dueAt: row.due_at.toISOString(), revision: row.revision,
    completedAt: row.completed_at?.toISOString() ?? null };
}
export function decodeCheckinReplica(raw: unknown): CheckinRow {
  const data = object(raw, ["version","id","label","timezone","repeat","firstAt","dueAt","revision","completedAt"]);
  const revision = data.revision;
  if (data.version !== 1 || !isReceiptId(data.id) || typeof revision !== "number" ||
      !Number.isSafeInteger(revision) || revision < 1 || revision >= 2147483647) throw new Error("Invalid check-in version");
  const parsed = parseCheckin({ id: data.id, label: data.label, timezone: data.timezone, repeat: data.repeat, dueAt: data.firstAt });
  const first = timestamp(data.firstAt), due = timestamp(data.dueAt);
  const completed = data.completedAt === null ? null : timestamp(data.completedAt);
  if (!parsed.repeat || revision === 1) {
    if (+due !== +first || (revision !== 1 && revision !== 2) || !!completed !== (revision === 2)) throw new Error("Invalid one-time check-in state");
  } else {
    // Every replica must land on the same shared recurrence schedule; a valid later revision may skip missed periods.
    if (completed || +due <= +first || +nextCheckinDate(first, new Date(+due - 1_000), parsed.repeat, parsed.timezone) !== +due)
      throw new Error("Invalid recurring check-in state");
  }
  return { id: parsed.id, label: parsed.label, timezone: parsed.timezone, repeat: parsed.repeat, revision,
    first_at: first, due_at: due, completed_at: completed };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([k,v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  return JSON.stringify(value);
}
export function compareReport(current: ReportReplica | null, incoming: ReportReplica): ReportCheckinResult {
  return !current ? "inserted" : canonical(current) === canonical(incoming) ? "exists" : "conflict";
}
export function compareCheckin(current: CheckinRow | null, next: CheckinRow): ReportCheckinResult {
  if (!current) return "inserted";
  if (next.id !== current.id || next.label !== current.label || next.timezone !== current.timezone
      || next.repeat !== current.repeat || +next.first_at !== +current.first_at) return "conflict";
  if (current.revision === next.revision) return +current.due_at === +next.due_at
      && Number(current.completed_at) === Number(next.completed_at) && !!current.completed_at === !!next.completed_at ? "exists" : "conflict";
  // Treat inconsistent chronology as a conflict even if the replica claims a later revision.
  const [earlier, later] = current.revision < next.revision ? [current,next] : [next,current];
  if (earlier.completed_at || (later.repeat ? +later.due_at <= +earlier.due_at : !later.completed_at))
    return "conflict";
  return later === current ? "retained" : "updated";
}
