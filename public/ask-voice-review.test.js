import { expect, it } from "vitest";
import { reviewIntent, sessionIntent } from "./ask-voice-review.js";
it("only accepts an explicit, complete review command", () => {
  expect(reviewIntent("Save both outfits.")).toEqual({ kind: "save" });
  expect(reviewIntent("Please don't save that.")).toEqual({ kind: "cancel" });
  expect(reviewIntent("repeat")).toEqual({ kind: "repeat" });
  for (const text of [
    "yes",
    "would you save it?",
    "don't save but maybe later",
    "then save both outfits",
    "save both outfits yesterday",
    "she said save",
  ])
    expect(reviewIntent(text)).toEqual({ kind: "unknown" });
});
it("captures one person's correction without assigning a whole sentence to their clothes", () => {
  expect(reviewIntent("Actually, I wore a red hoodie instead.")).toEqual({ kind: "correct", person: "me", clothing: "a red hoodie" });
  expect(reviewIntent("Change Maya's outfit to a blue rain shell")).toEqual({
    kind: "correct",
    person: "Maya",
    clothing: "a blue rain shell",
  });
  expect(reviewIntent("Maya wore a rain shell and gloves.")).toEqual({
    kind: "correct",
    person: "Maya",
    clothing: "a rain shell and gloves",
  });
  expect(reviewIntent("Maya wore a rain shell and I wore a hoodie").kind).toBe("unknown");
  expect(sessionIntent("Stop listening.")).toBe("end");
  expect(sessionIntent("pause")).toBe("pause");
});

it("parses a spoken time without treating bare numbers as confirmation", () => {
  expect(reviewIntent("at 5 PM")).toEqual({ kind: "time", time: "17:00" });
  expect(reviewIntent("The time was 06:40.")).toEqual({ kind: "time", time: "06:40" });
  expect(reviewIntent("25:00").kind).toBe("unknown");
  expect(reviewIntent("five").kind).toBe("unknown");
});
