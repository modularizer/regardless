/** Store only normalized, private setup previews. No credentials, raw LAN URLs, or source enrollment. */
import type { Database } from "../storage/database.js";
import { getArchivedProviderResponse, saveProviderResponse } from "./provider-archive.js";

export async function archivedSensorPreview(db: Database, source: "thermostat" | "home-assistant", read: () => Promise<unknown>) {
  const key = new URL("https://local-device.invalid/setup-preview/" + source);
  // A preview always verifies the connection now; the probe is only to fail closed before the LAN read.
  await getArchivedProviderResponse(db, key);
  const normalized = await read();
  const receipt = await saveProviderResponse(db, key, {
    body: Buffer.from(JSON.stringify(normalized)),
    retrievedAt: new Date().toISOString(),
    status: 200,
    contentType: "application/json",
  });
  return JSON.parse(receipt.body.toString("utf8")) as unknown;
}
