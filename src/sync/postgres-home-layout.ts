/** Reuse hosted home layout validation, compare-and-swap, and its transactional change event. */
import { HomeLayoutError, readHomeLayout, saveHomeLayout } from "../answer-tools/home-layout.js";
import type { Database } from "../storage/database.js";
import { requireHouseholdProfile } from "../storage/household.js";
import { withPersonalOwner } from "../storage/personal-scope.js";
import { compareLayout, decodeLayoutTransfer, layoutSnapshot, type HomeLayoutSyncResult } from "./home-layout.js";

export class PostgresHomeLayoutSync {
  constructor(private readonly db: Database, private readonly owner: string) {}
  reader = {
    list: async () => {
      await requireHouseholdProfile(this.db.pool, this.owner);
      return withPersonalOwner(this.owner, async () => layoutSnapshot(await readHomeLayout(this.db)));
    },
    read: async () => null,
  };
  async accept(input: unknown): Promise<HomeLayoutSyncResult | "invalid"> {
    let command: ReturnType<typeof decodeLayoutTransfer>;
    try { command = decodeLayoutTransfer(input); } catch { return "invalid"; }
    await requireHouseholdProfile(this.db.pool, this.owner);
    return withPersonalOwner(this.owner, async () => {
      const here = await readHomeLayout(this.db), state = layoutSnapshot(here);
      if (state.support !== "portable") return "unsupported";
      const decision = await compareLayout(command.base, command.copy, state.copy);
      if (decision !== "inserted" && decision !== "updated") return decision;
      try { await saveHomeLayout(this.db, { ...command.copy, revision: here.revision }); }
      catch (error) {
        if (error instanceof HomeLayoutError && error.status === 409) return "conflict";
        throw error;
      }
      return decision;
    });
  }
}
