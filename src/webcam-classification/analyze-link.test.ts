import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { Database } from "../storage/database.js";
import { readImage } from "../webcams/archive.js";
import { inspectImage } from "../webcams/images.js";
import { analyzeWebcamLink, parseWebcamLink } from "./analyze-link.js";
import { classificationTasks } from "./store.js";
const valid = () => ({
  url: "https://cameras.example.net/cam.jpg",
  cameraId: "link-" + randomUUID(),
  label: "Fixture camera",
  credit: "Controlled image",
  latitude: 44,
  longitude: -121,
  permissionConfirmed: true,
  mode: "both",
});
it("requires explicit permission and a bounded public HTTPS link", () => {
  expect(() => parseWebcamLink({ ...valid(), permissionConfirmed: false })).toThrow("Confirm permission");
  expect(() => parseWebcamLink({ ...valid(), url: "https://127.0.0.1/foo" })).toThrow("public HTTPS");
  expect(() => parseWebcamLink({ ...valid(), url: "https://user:secret@cameras.example.net/foo" })).toThrow("public HTTPS");
  expect(() => parseWebcamLink({ ...valid(), longitude: 181 })).toThrow("coordinates");
});
const url = process.env.RASTER_TEST_DATABASE_URL;
it.skipIf(!url)("archives a unique snapshot, OCR evidence and private agent review task", async () => {
  const db = new Database(url ?? "");
  const fixture = process.env.WEBCAM_LINK_OCR_TEST_IMAGE;
  const image = inspectImage(
    fixture
      ? await readFile(fixture)
      : Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=", "base64"),
  );
  const input = valid();
  try {
    const read = async () => image;
    const ok = await analyzeWebcamLink(db, input, { read, ...(fixture ? {} : { ocr: async () => "Temperature 32 °F" }) });
    expect(ok.ocr).toMatchObject({ status: "recorded", recording: { measurements: [{ value: 0, unit: "°C" }] } });
    expect(ok.agent).toMatchObject({ status: "pending" });
    const capture = await analyzeWebcamLink(db, { ...valid(), mode: "capture" }, { read });
    expect(capture).toMatchObject({ ocr: { status: "not-requested" }, agent: { status: "not-requested" } });
    await expect(
      analyzeWebcamLink(db, input, {
        read: async () => {
          throw new Error("Do not re-fetch");
        },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await readImage(db, ok.captureId))?.bytes).toEqual(image.bytes);
    const missing = await analyzeWebcamLink(
      db,
      { ...valid(), mode: "ocr" },
      {
        read,
        ocr: async () => {
          throw new Error("Tesseract is not installed.");
        },
      },
    );
    expect(missing.ocr.status).toBe("unavailable");
    expect(await classificationTasks(db, missing.captureId)).toMatchObject([{ state: "failed" }]);
    expect(await readImage(db, missing.captureId)).not.toBeNull();
  } finally {
    await db.close();
  }
});
