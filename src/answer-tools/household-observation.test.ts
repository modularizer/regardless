import { describe, expect, it } from "vitest";
import { planHouseholdObservation } from "./household-observation.js";
const profiles = [
  { id: "self-hosted", name: "Torin", relationship: "other" },
  { id: "anna", name: "Anna", relationship: "wife" },
  { id: "kid", name: "Ava Lee", relationship: "child" },
];
const parse = (text: string) => planHouseholdObservation(text, profiles, "self-hosted");
describe("one sentence across separate household logs", () => {
  it("splits clothing lists only at explicit subjects and preserves distinct comfort", async () => {
    const result = await parse("I wore a hat and gloves and felt cold, and my wife wore a fleece and she felt warm.");
    expect(result?.drafts.map(({ profileId, draft }) => [profileId, draft.clothing, draft.comfort])).toEqual([
      ["self-hosted", "a hat and gloves", "cold"],
      ["anna", "a fleece", "warm"],
    ]);
  });
  it("handles names case-insensitively, reverse order, and a shared weather preamble", async () => {
    const result = await parse("It was 41 degrees Fahrenheit; AVA LEE wore ski pants; my WIFE wore a coat and I was wearing a fleece.");
    expect(result?.drafts.map(({ profileId, draft }) => [profileId, draft.clothing, draft.measurements?.temperatureC])).toEqual([
      ["kid", "ski pants", 5],
      ["anna", "a coat", 5],
      ["self-hosted", "a fleece", 5],
    ]);
  });
  it("applies an explicit trailing outside temperature to each outfit", async () => {
    const result = await parse("I wore a sweater while Anna wore a fleece, and it was 41 °F.");
    expect(result?.drafts.map(({ draft }) => [draft.clothing, draft.measurements?.temperatureC])).toEqual([
      ["a sweater", 5],
      ["a fleece", 5],
    ]);
  });
  it("recognizes a timestamp before the speaker and never reinterprets a primary relationship", async () => {
    const result = await parse("Yesterday at 5 PM I wore a fleece and my wife wore a coat.");
    expect(result?.drafts.map(({ profileId, draft }) => [profileId, draft.clothing])).toEqual([
      ["self-hosted", "a fleece"],
      ["anna", "a coat"],
    ]);
    await expect(planHouseholdObservation("I wore boots and my wife wore a coat", profiles, "kid")).rejects.toThrow("profile name");
    await expect(parse("I wore a fleece and she wore a coat.")).rejects.toThrow("ambiguous pronoun");
  });
  it("abstains for a single personal outfit and fails closed for unclear attribution", async () => {
    await expect(parse("I wore a hat and gloves.")).resolves.toBeUndefined();
    await expect(parse("I wore gloves and Morgan wore a fleece.")).rejects.toThrow("Morgan");
    await expect(parse("We wore warm coats.")).rejects.toThrow("Name each person");
    await expect(
      planHouseholdObservation(
        "My wife wore boots and I wore sneakers",
        [...profiles, { id: "second", name: "Ann", relationship: "wife" }],
        "self-hosted",
      ),
    ).rejects.toThrow("More than one profile");
  });
});
