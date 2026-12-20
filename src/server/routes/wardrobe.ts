/** Private wardrobe items, photos and garment drafts. */
import { planGarmentPhoto } from "../../personal-weather/garment-photo-plan.js";
import { checkGarmentRecipe, garmentPatterns, garmentTemplates, sleeveCuts } from "../../personal-weather/garment-tools.js";
import {
  readWardrobePhoto,
  removeWardrobePhoto,
  saveWardrobePhoto,
  stripWardrobePhotoMetadata,
} from "../../personal-weather/wardrobe-photo.js";
import { listWardrobe, removeWardrobeItem, saveWardrobeItem } from "../../personal-weather/wardrobe.js";
import { sensorError } from "../http-errors.js";
import type { LocalWriteRequest, LogResponse, PhotoRequest, HttpApp } from "../http-types.js";
import { localWrite, sensorDb, sensorGet, sensorId, sensorPost } from "../http.js";
import { readPhotoRequest } from "../photo-request.js";

export function mountWardrobeRoutes(app: HttpApp): void {
  sensorGet(app, "myWardrobe", async (db) => ({ items: await listWardrobe(db) }));
  sensorPost(app, "saveWardrobeItem", saveWardrobeItem, 201);
  sensorPost(app, "removeWardrobeItem", removeWardrobeItem);
  app.post("/uploadWardrobePhoto", async (req: PhotoRequest, res: LogResponse) => {
    if (!localWrite(req, res, false)) return;
    const db = sensorDb(res);
    if (!db) return;
    try {
      const photo = await readPhotoRequest(req);
      res.status(201).json(await saveWardrobePhoto(db, sensorId(req.query), photo.bytes, photo.mime));
    } catch (error) {
      sensorError(res, error);
    }
  });
  sensorPost(app, "removeWardrobePhoto", (db, input) => removeWardrobePhoto(db, sensorId(input)));
  app.post("/draftGarmentPhoto", async (req: PhotoRequest, res: LogResponse) => {
    if (!localWrite(req, res, false)) return;
    if (req.headers["x-regardless-photo-consent"] !== "1") {
      res.status(403).json({ error: "Confirm photo sharing before asking the model." });
      return;
    }
    const db = sensorDb(res);
    if (!db) return;
    try {
      const id = sensorId(req.query);
      const file = id === undefined ? await readPhotoRequest(req) : await readWardrobePhoto(db, id);
      if (!file) {
        res.status(404).json({ error: "This wardrobe photo was not found." });
        return;
      }
      const pixels = stripWardrobePhotoMetadata(file.bytes, file.mime);
      res.json(await planGarmentPhoto({ photo: pixels, mimeType: file.mime, allowCloud: true }));
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/garmentTemplates", (_req: unknown, res: LogResponse) =>
    res.json({ templates: garmentTemplates, patterns: garmentPatterns, sleeveCuts }),
  );
  app.post("/checkGarmentRecipe", (req: LocalWriteRequest, res: LogResponse) => {
    if (!localWrite(req, res)) return;
    try {
      res.json(checkGarmentRecipe(req.body));
    } catch (error) {
      sensorError(res, error);
    }
  });
}
