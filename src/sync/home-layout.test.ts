import { expect, it } from "vitest";
import { defaultHomeLayout } from "../answer-tools/home-layout-domain.js";
import { compareLayout, decodeLayoutTransfer, layoutHash, layoutSnapshot, type HomeLayoutCopy } from "./home-layout.js";

const layout = (label: string): HomeLayoutCopy => ({
  version: 1,
  widgets: ["forecast-notices", "forecast-confidence"],
  shortcuts: ["forecast-compare"],
  bookmarks: [{ id: "trail", label, path: "/ask?q=Trail%20forecast" }],
});

it("keeps ordering and uses the common content instead of device-specific revisions", async () => {
  const v = layout("First");
  const a = layoutSnapshot({ revision: 1, ...v }),
    b = layoutSnapshot({ revision: 5, ...v });
  expect(a).toEqual(b);
  expect(await layoutHash(v)).not.toBe(await layoutHash({ ...v, widgets: [...v.widgets].reverse() }));
  expect(await compareLayout(null, v, v)).toBe("exists");
  expect(await compareLayout(null, v, null)).toBe("inserted");
  expect(layoutSnapshot(defaultHomeLayout())).toEqual({ support: "portable", copy: null });
});

it("applies one-sided edits, retains a newer copy and refuses concurrent divergence", async () => {
  const prior = layout("Agreed"),
    a = layout("Browser"),
    b = layout("Host");
  const base = await layoutHash(prior);
  expect(await compareLayout(null, a, b)).toBe("conflict");
  expect(await compareLayout(base, a, prior)).toBe("updated");
  expect(await compareLayout(base, prior, b)).toBe("retained");
  expect(await compareLayout(base, a, b)).toBe("conflict");
  expect(await compareLayout(base, b, null)).toBe("inserted");
});

it("validates hosted-only fields and refuses revisions, artwork or unsafe bookmark paths on the wire", () => {
  const here = layout("Layout");
  expect(layoutSnapshot({ revision: 2, ...here, shortcuts: ["weather-reports"] })).toEqual({ support: "unsupported", copy: null });
  expect(() => decodeLayoutTransfer({ base: null, copy: { ...here, revision: 1 } })).toThrow();
  expect(() => decodeLayoutTransfer({ base: null, copy: { ...here, images: {} } })).toThrow();
  expect(() =>
    decodeLayoutTransfer({ base: null, copy: { ...here, bookmarks: [{ id: "a", label: "A", path: "https://other.invalid" }] } }),
  ).toThrow();
  expect(() => decodeLayoutTransfer({ base: "not-a-hash", copy: here })).toThrow();
  expect(decodeLayoutTransfer({ base: null, copy: here }).copy).toEqual(here);
});
