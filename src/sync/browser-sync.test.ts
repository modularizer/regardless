/** Validate network boundaries without contacting a sync host. */
import { expect, it } from "vitest";
import { decodeReceiptIndex } from "./browser-sync.js";

const id = "01234567-89ab-cdef-0123-456789abcdef";
it("decodes bounded receipt pages and preserves their cursor", () => {
  expect(decodeReceiptIndex({ ids: [id], after: id })).toEqual({ ids: [id], after: id });
  expect(decodeReceiptIndex({ ids: [], after: null })).toEqual({ ids: [], after: null });
});
it("rejects malformed receipt pages before transfer", () => {
  for (const input of [
    null,
    [],
    {},
    { ids: [null], after: null },
    { ids: [id], after: "bad" },
    { ids: [], after: id },
    { ids: [id, id], after: null },
    { ids: Array(65).fill(id), after: null },
  ]) {
    expect(() => decodeReceiptIndex(input)).toThrow("invalid page");
  }
});
