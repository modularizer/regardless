import { describe, expect, it } from "vitest";
import { compareCheckin, compareReport, decodeCheckinReplica, decodeReportReplica } from "./reports.js";
import { hostedReportRules } from "../answer-tools/custom-reports.js";
const id = "6ee3cbcc-5649-4ab2-b81a-3db53a79d530";
const base = { version: 1, id, label: "Measure snow", timezone: "America/Los_Angeles", repeat: "daily",
  firstAt: "2026-03-07T10:30:00.000Z", dueAt: "2026-03-07T10:30:00.000Z", completedAt: null, revision: 1 };
describe("report sync preserves immutable answers", () => {
  const original = { version:1,id,createdAt:"2026-03-07T10:30:00.000Z",spec:{title:"Snow",fields:[
    {id:"depth",kind:"number",label:"Depth"}, {id:"notes",kind:"text",label:"Notes"}
  ]},values:{depth:2,notes:"Snowy"} };
  const decode = (value: unknown) => decodeReportReplica(value, hostedReportRules);
  it("treats differently ordered JSON as identical", () => {
    expect(compareReport(decode(original), decode({...original,values:{notes:"Snowy",depth:2}}))).toBe("exists");
  });
  it("rejects changes to report answers or timestamp", () => {
    expect(compareReport(decode(original),decode({...original,values:{depth:3}}))).toBe("conflict");
    expect(compareReport(decode(original),decode({...original,createdAt:"2026-03-07T10:30:00.001Z"}))).toBe("conflict");
  });
});
describe("check-in sync never rewinds or resurrects", () => {
  it("advances a real DST recurrence but retains it against an older copy", () => {
    const one = decodeCheckinReplica(base), two = decodeCheckinReplica({...base,revision:2,dueAt:"2026-03-08T10:30:00.000Z"});
    expect(compareCheckin(one,two)).toBe("updated");
    expect(compareCheckin(two,one)).toBe("retained");
    expect(() => decodeCheckinReplica({...base,revision:2,dueAt:"2026-03-08T09:30:00.000Z"})).toThrow();
  });
  it("refuses different content and divergent/skipped recurrence state at the same revision", () => {
    const two = decodeCheckinReplica({...base,revision:2,dueAt:"2026-03-08T10:30:00.000Z"});
    const divergent = decodeCheckinReplica({...base,revision:2,dueAt:"2026-03-09T09:30:00.000Z"});
    const rewind = decodeCheckinReplica({...base,revision:3,dueAt:"2026-03-08T10:30:00.000Z"});
    expect(compareCheckin(two,divergent)).toBe("conflict");
    expect(compareCheckin(two,rewind)).toBe("conflict");
    expect(compareCheckin(two,{ ...divergent,label:"Old prompt" })).toBe("conflict");
  });
  it("transfers a finished tombstone even to an empty replica and ignores older active copies", () => {
    const one = decodeCheckinReplica({...base,repeat:null});
    const done = decodeCheckinReplica({...base,repeat:null,revision:2,completedAt:"2026-03-10T10:30:00.000Z"});
    expect(compareCheckin(one,done)).toBe("updated");
    expect(compareCheckin(done,one)).toBe("retained");
    expect(compareCheckin(null,done)).toBe("inserted");
    expect(compareCheckin(done,done)).toBe("exists");
    expect(() => decodeCheckinReplica({...base,repeat:null,revision:3})).toThrow();
  });
});
