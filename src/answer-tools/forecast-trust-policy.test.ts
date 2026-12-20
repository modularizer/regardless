import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { saveHouseholdProfile } from "../storage/household.js";
import { draftTrustPolicy, readForecastTrustPolicy, saveForecastTrustPolicy } from "./forecast-trust-policy.js";

const rule = { id: "winter", source: "gfs_seamless", weight: 2, when: { season: "DJF" } };
it("validates source and policy shape for readback", () => {
  expect(draftTrustPolicy({ revision: 0, rules: [rule] })).toEqual({ revision: 0, rules: [rule] });
  expect(() => draftTrustPolicy({ revision: 0, rules: [{ ...rule, source: "unlisted" }] })).toThrow("source");
  expect(() => draftTrustPolicy({ revision: 0, rules: [rule], unsafe: true })).toThrow("ordered");
});
it.skipIf(!process.env.RASTER_TEST_DATABASE_URL)("keeps policies separate per profile and rejects stale replacements", async () => {
  const db = new Database(process.env.RASTER_TEST_DATABASE_URL ?? "");
  try {
    const profile = await saveHouseholdProfile(db, { name: "Rule tester " + randomUUID() });
    const initial = await withPersonalOwner(profile.id, () => readForecastTrustPolicy(db));
    expect(initial.rules).toEqual([]);
    const output = await withPersonalOwner(profile.id, () => saveForecastTrustPolicy(db, { revision: initial.revision, rules: [rule] }));
    expect(output).toMatchObject({ revision: 1, rules: [rule] });
    expect((await readForecastTrustPolicy(db)).rules).not.toContainEqual(rule);
    await expect(withPersonalOwner(profile.id, () => saveForecastTrustPolicy(db, { revision: 0, rules: [] }))).rejects.toMatchObject({
      status: 409,
    });
  } finally {
    await db.close();
  }
});
