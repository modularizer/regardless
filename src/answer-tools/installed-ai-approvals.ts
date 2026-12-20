/** Durable, local opt-in decisions; a grant is not execution authority or a provider session. */
import { randomUUID } from "node:crypto";
import { appendEvent } from "../events/postgres.js";
import type { Database } from "../storage/database.js";
import { primaryProfileId } from "../storage/personal-scope.js";
import { discoverInstalledAi, installedAiCatalog, type InstalledAiId } from "./installed-ai.js";

interface StoredApproval {
  tool_id: InstalledAiId;
  fingerprint: string;
  approved: boolean;
  revision: number;
  updated_at: Date;
}
export class InstalledAiError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function parseInstalledAiDecision(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new InstalledAiError("Choose a detected tool and an approval decision.");
  }
  const values = Object.fromEntries(Object.entries(input));
  const tool = installedAiCatalog.find((item) => item.id === values.id);
  if (
    Object.keys(values).length !== 3 ||
    !tool ||
    typeof values.approved !== "boolean" ||
    typeof values.fingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(values.fingerprint)
  ) {
    throw new InstalledAiError("Choose a detected tool and an approval decision.");
  }
  return { id: tool.id, approved: values.approved, fingerprint: values.fingerprint };
}

type Discover = typeof discoverInstalledAi;

export async function listInstalledAi(db: Database, discover: Discover = discoverInstalledAi) {
  const [tools, { rows }] = await Promise.all([
    discover(),
    db.pool.query<StoredApproval>("SELECT tool_id, fingerprint, approved, revision, updated_at FROM installed_ai_approvals"),
  ]);
  return tools.map((tool) => {
    const latest = rows.find((row) => row.tool_id === tool.id && row.fingerprint === tool.fingerprint);
    return { ...tool, approved: latest?.approved === true, decidedAt: latest?.updated_at.toISOString() ?? null };
  });
}

export async function decideInstalledAi(db: Database, input: unknown, discover: Discover = discoverInstalledAi) {
  const decision = parseInstalledAiDecision(input);
  const current = (await discover()).find((tool) => tool.id === decision.id);
  if (!current || current.fingerprint !== decision.fingerprint) {
    throw new InstalledAiError("The installation changed. Rescan before approving or revoking it.", 409);
  }
  await db.transaction(async (client) => {
    const { rows } = await client.query<StoredApproval>(
      `INSERT INTO installed_ai_approvals (tool_id, fingerprint, approved, revision)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (tool_id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint, approved=EXCLUDED.approved,
        revision=installed_ai_approvals.revision+1, updated_at=clock_timestamp()
       WHERE (installed_ai_approvals.fingerprint, installed_ai_approvals.approved)
        IS DISTINCT FROM (EXCLUDED.fingerprint, EXCLUDED.approved)
       RETURNING *`,
      [decision.id, decision.fingerprint, decision.approved],
    );
    const change = rows[0];
    if (!change) return;
    const key = "installed-ai:" + decision.id;
    const now = change.updated_at.toISOString();
    await appendEvent(client, {
      id: randomUUID(),
      type: decision.approved ? "installed-ai.approved" : "installed-ai.revoked",
      version: 1,
      aggregateId: key,
      aggregateSequence: change.revision,
      scope: { ownerId: primaryProfileId },
      correlationId: key,
      occurredAt: now,
      recordedAt: now,
      payload: { toolId: decision.id, approved: decision.approved, actor: "local-admin" },
    });
  });
}
