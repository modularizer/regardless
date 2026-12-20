import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Database } from "../storage/database.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { OutfitBotConversation } from "./bot-outfits.js";
import { outfitBotGrant } from "./bot-outfit-auth.js";

const env = {
  REGARDLESS_AGENT_TOKEN: "ordinary-read-only-agent-token-993009",
  REGARDLESS_OUTFIT_BOT_TOKEN: "narrow-bot-test-only-643596734659493",
  REGARDLESS_OUTFIT_BOT_PROFILE: "self-hosted",
};
const auth = "Bearer " + env.REGARDLESS_OUTFIT_BOT_TOKEN;
it("requires a different opt-in token and no unconfigured household profile", () => {
  expect(outfitBotGrant(auth, {})).toBeUndefined();
  expect(outfitBotGrant("Bearer " + env.REGARDLESS_AGENT_TOKEN, env)).toBeUndefined();
  expect(outfitBotGrant(auth, { ...env, REGARDLESS_AGENT_TOKEN: env.REGARDLESS_OUTFIT_BOT_TOKEN })).toBeUndefined();
  expect(outfitBotGrant(auth, { ...env, REGARDLESS_OUTFIT_BOT_ALLOWED_PROFILES: randomUUID() })).toBeUndefined();
  expect(outfitBotGrant(auth, env)).toEqual({ speaker: "self-hosted", profiles: ["self-hosted"] });
});

const database = process.env.RASTER_TEST_DATABASE_URL;
describe.skipIf(!database)("authenticated headless outfit conversation", () => {
  const db = new Database(database ?? "not-enabled");
  afterAll(() => db.close());
  const location = {
    latitude: 44.05,
    longitude: -121.3,
    timezone: "America/Los_Angeles",
    localTime: "2025-01-30T09:00",
    placeLabel: "Bend",
  };
  it("stages and revises, prevents stale or ambiguous approvals, then saves exactly once", async () => {
    const primary = await saveHouseholdProfile(db, { name: "Bot Test " + randomUUID().slice(0, 8) });
    const second = await saveHouseholdProfile(db, { name: "Taylor " + randomUUID().slice(0, 8) });
    const authorized = { speaker: primary.id, profiles: [primary.id, second.id] };
    const restricted = { speaker: primary.id, profiles: [primary.id] };
    const app = new OutfitBotConversation();
    await expect(
      app.handle(db, restricted, { action: "stage", sentence: `I wore fleece and ${second.name} wore a rain shell`, location }),
    ).rejects.toThrow();
    await expect(app.handle(db, authorized, { action: "stage", sentence: "My best friend wore a shell", location })).rejects.toThrow(
      /I wore/,
    );
    const original = await app.handle(db, authorized, {
      action: "stage",
      sentence: `I wore fleece and ${second.name} wore a rain shell`,
      location,
    });
    expect(original).toMatchObject({ status: "needs_confirmation", summary: expect.stringContaining(second.name + ": a rain shell") });
    await expect(app.handle(db, restricted, { action: "review", draftId: original.draftId })).rejects.toMatchObject({ status: 404 });
    const corrected = await app.handle(db, authorized, {
      action: "revise",
      draftId: original.draftId,
      sentence: `I wore fleece and ${second.name} wore a wool jacket`,
      location,
    });
    await expect(
      app.handle(db, authorized, { action: "confirm", draftId: original.draftId, confirmation: "save these outfits" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(app.handle(db, authorized, { action: "confirm", draftId: corrected.draftId, confirmation: "okay" })).rejects.toMatchObject(
      { status: 400 },
    );
    expect(
      (await db.pool.query("SELECT clothing FROM personal_weather_entries WHERE owner_id=ANY($1)", [[primary.id, second.id]])).rows,
    ).toEqual([]);
    const confirmation = { action: "confirm", draftId: corrected.draftId, confirmation: "Save these outfits." };
    const [one, two] = await Promise.all([app.handle(db, authorized, confirmation), app.handle(db, authorized, confirmation)]);
    expect(one).toEqual(two);
    expect(one).toMatchObject({ status: "saved", observationCount: 2 });
    expect(
      (
        await db.pool.query("SELECT clothing FROM personal_weather_entries WHERE owner_id=ANY($1) ORDER BY clothing", [
          [primary.id, second.id],
        ])
      ).rows,
    ).toEqual([{ clothing: "a wool jacket" }, { clothing: "fleece" }]);
  });
  it("expires an unconfirmed draft", async () => {
    const person = await saveHouseholdProfile(db, { name: "Expiring " + randomUUID().slice(0, 8) });
    const scope = { speaker: person.id, profiles: [person.id] };
    let now = Date.parse("2026-01-01");
    const app = new OutfitBotConversation(() => now);
    const draft = await app.handle(db, scope, { action: "stage", sentence: "I wore a rain shell", location });
    now += 300_001;
    await expect(
      app.handle(db, scope, { action: "confirm", draftId: draft.draftId, confirmation: "save these outfits" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
