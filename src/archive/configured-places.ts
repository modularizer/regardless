/** Operator-selected collection plan. No path, schedule changes, or write access from a browser. */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { watchPlanPreview } from "./watch-plan.js";
import { locationKey } from "./snapshots.js";
import { items, record } from "../weather/model.js";

const limit = 16_384;
export async function configuredCollectionPlaces(path = process.env.REGARDLESS_COLLECTION_WATCH_FILE) {
  if (!path) return { status: "off", places: [] };
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    let raw: unknown;
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > limit) return { status: "unavailable", places: [] };
      const buffer = Buffer.alloc(limit + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > limit) return { status: "unavailable", places: [] };
      raw = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
    } finally {
      await file.close();
    }
    const { points } = watchPlanPreview(raw);
    const grouped = record(raw);
    const labels = new Map<string, string>();
    const zones = new Map<string, string>();
    for (const row of Array.isArray(raw) ? raw : [...items(grouped.places), ...items(grouped.regions)]) {
      const { latitude, longitude, name, timezone } = record(row);
      if (typeof latitude !== "number" || typeof longitude !== "number") continue;
      const key = locationKey({ latitude, longitude });
      if (typeof name === "string" && name.trim()) labels.set(key, name.trim().slice(0, 100));
      if (typeof timezone === "string" && timezone && timezone.length <= 64) {
        try { new Intl.DateTimeFormat("en", { timeZone: timezone }); zones.set(key, timezone); }
        catch { /* Resolve the timezone through the normal location lookup instead. */ }
      }
    }
    return {
      status: "ready",
      places: points.map(({ key, latitude, longitude }) => ({
        latitude,
        longitude,
        name: labels.get(key) ?? latitude.toFixed(4) + ", " + longitude.toFixed(4),
        ...(zones.has(key) ? { timezone: zones.get(key) } : {}),
      })),
    };
  } catch {
    return { status: "unavailable", places: [] };
  }
}
