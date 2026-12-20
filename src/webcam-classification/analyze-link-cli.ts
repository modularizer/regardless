/** One owner-requested link analysis, with explicit consent. */
import { Database } from "../storage/database.js";
import { analyzeWebcamLink } from "./analyze-link.js";

async function main() {
  const [url, cameraId, label, credit, lat, lon, ...flags] = process.argv.slice(2);
  if (
    !url ||
    !cameraId ||
    !label ||
    !credit ||
    !lat?.trim() ||
    !lon?.trim() ||
    !flags.includes("--permission-confirmed") ||
    flags.some((flag) => !["--permission-confirmed", "--agent", "--both", "--capture"].includes(flag)) ||
    ["--agent", "--both", "--capture"].filter((flag) => flags.includes(flag)).length > 1
  ) {
    throw new Error("Usage: webcam:analyze-link URL CAMERA_ID LABEL CREDIT LAT LON --permission-confirmed [--agent | --both | --capture]");
  }
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    console.log(
      JSON.stringify(
        await analyzeWebcamLink(db, {
          url,
          cameraId,
          label,
          credit,
          latitude: Number(lat),
          longitude: Number(lon),
          permissionConfirmed: true,
          mode: flags.includes("--capture") ? "capture" : flags.includes("--agent") ? "agent" : flags.includes("--both") ? "both" : "ocr",
        }),
        null,
        2,
      ),
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Webcam analysis failed.");
  process.exitCode = 1;
});
