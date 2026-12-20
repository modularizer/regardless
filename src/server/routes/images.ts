/** Archived image bytes. */
import { status as sourceCaptureStatus } from "../../agent-sources/jobs.js";
import { readRaster } from "../../environment/imagery.js";
import { readWardrobePhoto } from "../../personal-weather/wardrobe-photo.js";
import { readSportsPhoto } from "../../sports/photos.js";
import { localDatabase, readImage } from "../../webcams/archive.js";
import type { HttpApp } from "../http-types.js";

function imageRoute(read: typeof readImage) {
  return async (
    req: { params: { id?: string } },
    res: { status(code: number): { end(): void }; setHeader(name: string, value: string): void; end(bytes: Buffer): void },
  ) => {
    const db = localDatabase();
    if (!db || !req.params.id) {
      res.status(404).end();
      return;
    }
    try {
      const image = await read(db, req.params.id);
      if (!image) {
        res.status(404).end();
        return;
      }
      res.setHeader("Content-Type", image.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.end(image.bytes);
    } catch (error) {
      console.error("Archived image read failed", error instanceof Error ? error.name : "unknown");
      res.status(503).end();
    }
  };
}

export function mountImageRoutes(app: HttpApp): void {
  app.get("/webcamImage/:id", imageRoute(readImage));
  app.get("/rasterImage/:id", imageRoute(readRaster));
  app.get("/wardrobePhoto/:id", imageRoute(readWardrobePhoto));
  app.get("/sportsPhoto/:id", imageRoute(readSportsPhoto));
  app.get(
    "/agentCaptureStatus",
    async (
      _req: unknown,
      res: {
        status(code: number): { json(value: unknown): void };
        json(value: unknown): void;
      },
    ) => {
      const db = localDatabase();
      if (!db) {
        res.status(503).json({ error: "Enable the local archive to see source captures." });
        return;
      }
      try {
        res.json({ runs: await sourceCaptureStatus(db, undefined, true) });
      } catch {
        res.status(503).json({ error: "Capture history unavailable. Check the local database and migrations." });
      }
    },
  );
}
