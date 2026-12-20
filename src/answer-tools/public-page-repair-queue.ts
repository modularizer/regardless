/** A broken public page layout is eligible for the trusted browser worker, not an automatic model call. */
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { createCaptureTask } from "../agent-sources/contract.js";
import { queue } from "../agent-sources/jobs.js";
import type { Database } from "../storage/database.js";
import type { Publisher, PublisherPlace } from "../weather/public-pages/types.js";

export function availableForRepair(html: string) {
  const title = html.match(/<title\b[^>]*>([\s\S]{1,220}?)<\/title>/i)?.[1] ?? "";
  if (!/weather|forecast/i.test(title) || /forbidden|denied|challenge|captcha|not found|unavailable|error|log ?in/i.test(title))
    return false;
  return (
    !/<(?:form|div|iframe)\b[^>]*\b(?:id|action|src|title)\s*=\s*["'][^"']*(?:challenge-form|turnstile|captcha|verify you are|access-denied)/i.test(
      html,
    ) && !/<h1\b[^>]*>\s*(?:access denied|verify you are human|forbidden|unavailable|sign in)\b/i.test(html)
  );
}

export async function queuePublicPageRepair(
  db: Database,
  publisher: Publisher,
  place: PublisherPlace,
  url: URL,
  html: string,
  now: Date,
) {
  const connector = process.env.REGARDLESS_CLAUDE_BROWSER_CONNECTOR?.trim();
  if (!connector || !isAbsolute(connector) || !availableForRepair(html)) return false;
  const source = {
    id: "public-" + publisher.id,
    label: publisher.label,
    kind: "published-forecast" as const,
    mode: "browser" as const,
    policy: "auto" as const,
    origin: url.origin,
    url: url.href,
    cadenceMinutes: 6 * 60,
  };
  const location = {
    latitude: place.latitude,
    longitude: place.longitude,
    label: place.name ? [place.name, place.region].filter(Boolean).join(", ").slice(0, 160) : place.latitude + ", " + place.longitude,
  };
  return queue(db, createCaptureTask(source, { id: randomUUID(), location, requestedAt: now.toISOString() }), true);
}
