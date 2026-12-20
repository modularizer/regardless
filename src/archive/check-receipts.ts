/** Record successfully checked source time independently from the immutable payload. */
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "../storage/database.js";

export async function recordCheck(
  client: DatabaseClient,
  input: {
    owner: string;
    key: string;
    source: string;
    retrievedAt: string;
    captureId: string;
    kind: "forecast" | "environment";
    reused: boolean;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO archive_checks(id,owner_id,location_key,source_id,upstream_retrieved_at,forecast_capture_id,environment_capture_id,reused)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      randomUUID(),
      input.owner,
      input.key,
      input.source,
      input.retrievedAt,
      input.kind === "forecast" ? input.captureId : null,
      input.kind === "environment" ? input.captureId : null,
      input.reused,
    ],
  );
}
