/** Plat controller: one read surface for the browser and agent tooling. */
import { Controller, GET, POST } from "@modularizer/plat";
import { watchPlanPreview } from "../archive/watch-plan.js";
import { savedDay } from "../archive/snapshots.js";
import { localDatabase, webcamDay } from "../webcams/archive.js";
import { quakeDay } from "../environment/earthquake-day.js";
import { alertDay } from "../environment/alert-day.js";
import { findAddress, findStation, resolvePoint } from "../weather/location.js";
import { rasterDay } from "../environment/imagery.js";
import { stormDay } from "../environment/storm-day.js";
import { surfaceDay } from "../environment/surface.js";
import { environmentDay } from "../environment/archive.js";
import { exploreDay, extendedLead } from "../weather/explore.js";
import { nearbyWeatherSources } from "../weather/nearby-sources.js";
import { places } from "../weather/providers.js";
import type { ExploreInput } from "../weather/explore.js";

@Controller()
export class WeatherApi {
  @GET()
  getServiceStatus() {
    return { status: "running", explorer: true, collecting: false, localArchive: !!localDatabase() };
  }

  @GET()
  async searchPlaces(input: { name: string }) {
    const name = typeof input.name === "string" ? input.name.trim().normalize("NFC") : "";
    if (name.length < 2 || name.length > 80) return [];
    return places(name);
  }

  @GET()
  async findAddress(input: { address: string }) {
    return findAddress(typeof input.address === "string" ? input.address : "");
  }

  @GET()
  async findStation(input: { code: string }) {
    return findStation(typeof input.code === "string" ? input.code : "");
  }

  @GET()
  async resolvePoint(input: { latitude: number; longitude: number }) {
    return resolvePoint(Number(input.latitude), Number(input.longitude));
  }

  @GET()
  async nearbyWeatherSources(input: { latitude: number; longitude: number }) {
    return nearbyWeatherSources(Number(input.latitude), Number(input.longitude));
  }

  @POST()
  previewRegion(input: { name: string; latitude: number; longitude: number; radiusKm: number; spacingKm: number }) {
    return watchPlanPreview({ regions: [input] });
  }

  @GET()
  async getSavedForecast(input: { latitude: number; longitude: number; timezone: string; date: string; metric: string; capture?: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive reads are not enabled on this server");
    return savedDay(archive, { ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getWebcamDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive reads are not enabled on this server");
    return webcamDay(archive, { ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getExtendedLead(input: { latitude: number; longitude: number; timezone: string; metric: string; target: string }) {
    return extendedLead({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getEnvironmentDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    return environmentDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getRecordedEnvironment(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return environmentDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) }, archive);
  }

  @GET()
  async getSurfaceDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    return surfaceDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getRecordedSurface(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return surfaceDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) }, archive);
  }

  @GET()
  async getStormDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    return stormDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getRecordedStormDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return stormDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) }, archive);
  }

  @GET()
  async getRasterDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return rasterDay(archive, { ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getAlertDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    return alertDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getRecordedAlerts(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return alertDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) }, archive);
  }

  @GET()
  async getQuakeDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    return quakeDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) });
  }

  @GET()
  async getRecordedQuakeDay(input: { latitude: number; longitude: number; timezone: string; date: string }) {
    const archive = localDatabase();
    if (!archive) throw new Error("Local archive is not enabled");
    return quakeDay({ ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) }, archive);
  }

  @GET()
  async weatherDay(input: { latitude: number; longitude: number; timezone: string; date: string; metric: string; run?: string }) {
    const query: ExploreInput = { ...input, latitude: Number(input.latitude), longitude: Number(input.longitude) };
    return exploreDay(query);
  }
}
