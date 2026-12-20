/** Bounded, opt-in outfit conversation. A credentialed bot relays the user's explicit confirmation. */
import { randomUUID } from "node:crypto";
import type { Database } from "../storage/database.js";
import { listHouseholdProfiles } from "../storage/household.js";
import { parseEntry } from "../personal-weather/log.js";
import { planHouseholdObservation } from "./household-observation.js";
import { planObservation } from "./observation-plan.js";
import { saveHouseholdObservations } from "./household-save.js";
import type { OutfitBotGrant } from "./bot-outfit-auth.js";

export class OutfitBotError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const ttl = 5 * 60_000,
  maxDrafts = 32,
  maxPlanning = 4;
const draftIdPattern = /^[a-f0-9-]{36}$/;
const confirmPhrase = "save these outfits";
const exact = (source: Record<string, unknown>, fields: readonly string[]) => Object.keys(source).every((key) => fields.includes(key));

interface Context {
  latitude: number;
  longitude: number;
  timezone: string;
  localTime: string;
  placeLabel: string;
}
type Entries = Array<{
  id: string;
  profileId: string;
  notes: string;
  measurements?: { temperatureC?: number; apparentTemperatureC?: number };
  activity?: string;
  clothing?: string;
  comfort?: string;
  layersKeptOn?: string;
  layersTakenOff?: string;
  layersAdded?: string;
}>;
interface Saved {
  status: "saved";
  draftId: string;
  observationCount: number;
}
interface Draft {
  id: string;
  grantScope: string;
  expiry: number;
  context: Context;
  entries: Entries;
  summary: string;
  pending?: Promise<Saved>;
  saved?: Saved;
}
function safeText(input: unknown, limit: number): input is string {
  return typeof input === "string" && !!input.trim() && input.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(input);
}
function inputObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OutfitBotError("Use a JSON object.");
  return value as Record<string, unknown>;
}
function stageInputs(req: Record<string, unknown>) {
  if (!exact(req, ["action", "draftId", "sentence", "location"]) || !safeText(req.sentence, 2000))
    throw new OutfitBotError("Send one short outfit sentence.");
  const place = inputObject(req.location);
  const { latitude, longitude, timezone, localTime, placeLabel } = place;
  if (
    !exact(place, ["latitude", "longitude", "timezone", "localTime", "placeLabel"]) ||
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !safeText(timezone, 64) ||
    !safeText(localTime, 16) ||
    !safeText(placeLabel, 100)
  )
    throw new OutfitBotError("Provide the user's place label, coordinates, local date and time, and time zone.");
  return { sentence: req.sentence.trim(), context: { latitude, longitude, timezone, localTime, placeLabel: placeLabel.trim() } };
}
function review(draft: Draft) {
  return {
    status: "needs_confirmation",
    draftId: draft.id,
    expiresAt: new Date(draft.expiry).toISOString(),
    summary: draft.summary,
    confirmationPhrase: confirmPhrase,
  };
}

export class OutfitBotConversation {
  private readonly drafts = new Map<string, Draft>();
  private planning = 0;
  constructor(private readonly now: () => number = Date.now) {}
  async handle(db: Database, grant: OutfitBotGrant, value: unknown) {
    const req = inputObject(value),
      { action, draftId } = req;
    const now = this.now();
    for (const [key, draft] of this.drafts) if (draft.expiry <= now && !draft.pending) this.drafts.delete(key);
    const grantScope = JSON.stringify([grant.speaker, ...grant.profiles.slice().sort()]);
    const draft = typeof draftId === "string" && draftIdPattern.test(draftId) ? this.drafts.get(draftId) : undefined;

    if (action === "stage" || action === "revise") {
      if (action === "stage" && draftId !== undefined) throw new OutfitBotError("New drafts cannot supply an ID.");
      if (action === "revise" && (!draft || draft.grantScope !== grantScope || draft.expiry <= now))
        throw new OutfitBotError("Draft not found or expired.", 404);
      if (draft && (draft.pending || draft.saved)) throw new OutfitBotError("This draft is already being saved or was saved.", 409);
      if (this.planning >= maxPlanning || this.drafts.size + this.planning >= maxDrafts)
        throw new OutfitBotError("Outfit drafting is busy. Discard an old draft or try again shortly.", 429);
      const { sentence, context } = stageInputs(req);
      this.planning++;
      try {
        const profiles = (await listHouseholdProfiles(db)).filter((person) => grant.profiles.includes(person.id));
        const speaker = profiles.find((person) => person.id === grant.speaker);
        if (!speaker) throw new OutfitBotError("This bot is not attached to an available household profile.", 403);
        const grouped = await planHouseholdObservation(sentence, profiles, speaker.id);
        if (
          !grouped &&
          (!/\bI\s+(?:wore|was wearing)\b/i.test(sentence) || [...sentence.matchAll(/\b(?:wore|was wearing)\b/gi)].length !== 1)
        )
          throw new OutfitBotError("Say “I wore …” or name each person whose outfit you want to log.");
        const local = grouped ? null : await planObservation({ question: sentence });
        const proposed = grouped?.drafts ?? (local ? [{ profileId: speaker.id, name: speaker.name, draft: local.draft }] : []);
        if (!proposed.length || proposed.some((row) => !row.draft.clothing))
          throw new OutfitBotError("Say what each person wore so it can be reviewed.");
        const { placeLabel, ...coordinates } = context;
        const lines: string[] = [];
        const entries: Entries = proposed.map(({ profileId, name, draft: fields }) => {
          if (!grant.profiles.includes(profileId)) throw new OutfitBotError("One person is outside this bot’s permissions.", 403);
          const entry = { ...fields, id: randomUUID(), profileId };
          const { profileId: _profileId, ...weather } = entry;
          const checked = parseEntry({ measurements: {}, ...weather, ...coordinates, kind: "observation" });
          if (Date.parse(checked.validAt) > this.now()) throw new OutfitBotError("An outfit observation cannot be in the future.");
          const details = [
            checked.clothing,
            checked.comfort && "felt " + (checked.comfort === "just-right" ? "just right" : checked.comfort),
            checked.activity && "activity: " + checked.activity,
            checked.layersKeptOn && "kept: " + checked.layersKeptOn,
            checked.layersTakenOff && "removed: " + checked.layersTakenOff,
            checked.layersAdded && "added: " + checked.layersAdded,
            checked.measurements.temperatureC !== undefined && `${checked.measurements.temperatureC} °C`,
            checked.measurements.apparentTemperatureC !== undefined && `Feels like ${checked.measurements.apparentTemperatureC} °C`,
          ].filter(Boolean);
          lines.push(name + ": " + details.join("; "));
          return entry;
        });
        if (draft && (this.drafts.get(draft.id) !== draft || draft.pending || draft.saved || this.now() >= draft.expiry))
          throw new OutfitBotError("That draft changed or expired; start a new one.", 409);
        const summary = `${placeLabel} (${coordinates.latitude}, ${coordinates.longitude}), ${coordinates.localTime.replace("T", " ")} ${coordinates.timezone}. ${lines.join(". ")}.`;
        const next: Draft = { id: randomUUID(), grantScope, expiry: this.now() + ttl, context, entries, summary };
        if (draft) this.drafts.delete(draft.id);
        this.drafts.set(next.id, next);
        return review(next);
      } finally {
        this.planning--;
      }
    }

    if (action !== "review" && action !== "discard" && action !== "confirm") throw new OutfitBotError("Unknown outfit action.");
    if (!exact(req, action === "confirm" ? ["action", "draftId", "confirmation"] : ["action", "draftId"]))
      throw new OutfitBotError("Send only the current draft ID and required action fields.");
    if (!draft || draft.grantScope !== grantScope || draft.expiry <= now) throw new OutfitBotError("Draft not found or expired.", 404);
    if (action === "review") return draft.saved ?? review(draft);
    if (action === "discard") {
      if (draft.saved || draft.pending) throw new OutfitBotError("This outfit draft was saved or is being saved.", 409);
      this.drafts.delete(draft.id);
      return { status: "discarded", draftId: draft.id };
    }
    if (typeof req.confirmation !== "string" || !/^save these outfits[.!]?$/i.test(req.confirmation.trim()))
      throw new OutfitBotError('Ask the user to reply "save these outfits" after hearing or reading this draft.');
    if (draft.saved) return draft.saved;
    if (draft.pending) return draft.pending;
    const { placeLabel: _placeLabel, ...coordinates } = draft.context;
    draft.pending = saveHouseholdObservations(db, { ...coordinates, entries: draft.entries }).then(({ observations }) => {
      const result: Saved = { status: "saved", draftId: draft.id, observationCount: observations.length };
      draft.saved = result;
      return result;
    });
    try {
      return await draft.pending;
    } finally {
      delete draft.pending;
    }
  }
}
