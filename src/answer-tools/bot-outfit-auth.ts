/** A dedicated opt-in grant. It is never an agent, UI, paired-board, or MCP credential. */
import { timingSafeEqual } from "node:crypto";
import { isProfileId } from "../storage/household.js";

export interface OutfitBotGrant {
  speaker: string;
  profiles: readonly string[];
}
const strong = /^[A-Za-z0-9_-]{32,128}$/;

export function outfitBotGrant(authorization: unknown, environment: NodeJS.ProcessEnv = process.env): OutfitBotGrant | undefined {
  const token = environment.REGARDLESS_OUTFIT_BOT_TOKEN ?? "";
  const speaker = environment.REGARDLESS_OUTFIT_BOT_PROFILE;
  const configured = environment.REGARDLESS_OUTFIT_BOT_ALLOWED_PROFILES;
  if (!strong.test(token) || token === environment.REGARDLESS_AGENT_TOKEN || !isProfileId(speaker)) return;
  const profiles = configured === undefined ? [speaker] : configured.split(",").map((id) => id.trim());
  if (profiles.length > 8 || new Set(profiles).size !== profiles.length || !profiles.includes(speaker) || !profiles.every(isProfileId))
    return;
  const supplied = typeof authorization === "string" ? /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(authorization)?.[1] : undefined;
  if (!supplied || supplied.length !== token.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) return;
  return { speaker, profiles };
}
