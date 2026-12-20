import { describe, expect, it } from "vitest";
import {
  decodeReceipt, encodeReceipt, receiptPageSize, syncArchives, type Cursor, type SyncArchive,
} from "./archive-sync.js";
import { ProviderArchive, type ProviderArchiveRow } from "../weather/provider-archive-port.js";

function archive() {
  const rows = new Map<string, ProviderArchiveRow>();
  return {
    rows,
    async list(after: Cursor) {
      const next = [...rows.keys()].sort().filter(key => key > (after ?? ""));
      const ids = next.slice(0, receiptPageSize);
      return { ids, after: next.length > receiptPageSize ? ids.at(-1)! : null };
    },
    async read(id: string) { return rows.get(id) ?? null; },
    async accept(row: ProviderArchiveRow) {
      if (rows.has(row.receipt.id)) return "exists" as const;
      rows.set(row.receipt.id, row);
      return "inserted" as const;
    },
  } satisfies SyncArchive & { rows: Map<string, ProviderArchiveRow> };
}

async function receipt() {
  let stored!: ProviderArchiveRow;
  const writer = new ProviderArchive({
    async latest() { return null; },
    async byDate() { return []; },
    async append(value) { stored = value; },
  });
  await writer.save(new URL("https://api.open-meteo.com/v1/forecast?latitude=44&apikey=never-export"), {
    body: new TextEncoder().encode('{"temperature":4}'),
    status: 200, contentType: "application/json", retrievedAt: "2026-12-17T22:00:00.000Z",
  });
  return stored;
}

describe("weather archive sync", () => {
  it("copies exact compressed bytes without raw request secrets", async () => {
    const value = await receipt();
    const encoded = encodeReceipt(value);
    expect(encoded.providerUrl).not.toContain("never-export");
    expect(await decodeReceipt(encoded)).toEqual(value);
    await expect(decodeReceipt({ ...encoded, checksum: "0".repeat(64) })).rejects.toThrow();
    await expect(decodeReceipt({ ...encoded, providerUrl: "https://example.com/forecast" })).rejects.toThrow();
  });

  it("obeys each direction, pages across archives, and can safely rerun", async () => {
    const ports = { local: archive(), importedOnHost: archive(), host: archive(), importedOnBrowser: archive() };
    const value = await receipt();
    for (let i = 1; i <= receiptPageSize + 1; i++) {
      const id = "11111111-2222-4000-a000-" + i.toString(16).padStart(12, "0");
      await ports.local.accept({ ...value, receipt: { ...value.receipt, id } });
    }
    await ports.host.accept(value);
    expect(await syncArchives("off", ports)).toEqual({ uploaded: null, downloaded: null });
    expect(await syncArchives("upload", ports)).toEqual({ uploaded: { inserted: 65, existing: 0 }, downloaded: null });
    expect(await syncArchives("download", ports)).toEqual({ uploaded: null, downloaded: { inserted: 1, existing: 0 } });
    expect(await syncArchives("both", ports)).toEqual({ uploaded: { inserted: 0, existing: 65 }, downloaded: { inserted: 0, existing: 1 } });
    expect(ports.host.rows.size).toBe(1);
    expect(ports.local.rows.size).toBe(65);
  });
});
