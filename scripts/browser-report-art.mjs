/** Export precisely the hosted catalog and generated SVGs into the static app. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tsImport } from "tsx/esm/api";

export async function emitBrowserReportArt(output) {
  const [art, icons, scenes] = await Promise.all([
    tsImport("../src/answer-tools/report-art.ts", import.meta.url),
    tsImport("../src/answer-tools/expanded-report-icons.ts", import.meta.url),
    tsImport("../src/answer-tools/report-scene-library.ts", import.meta.url),
  ]);
  const dir = join(output, "report-art");
  const paths = [];
  await mkdir(dir, { recursive: true });
  async function emit(file, data) {
    if (typeof data !== "string" || !data) throw new Error("Missing browser report artwork: " + file);
    await writeFile(join(dir, file), data);
    paths.push("report-art/" + file);
  }
  await emit("index.json", art.reportArtIndex);
  await mkdir(join(dir, "icons-lucide"), { recursive: true });
  for (const bucket of icons.expandedReportIconBuckets)
    await emit("icons-lucide/" + bucket + ".svg", icons.expandedReportIconSprite(bucket));
  for (const scene of scenes.reportSceneLibrary)
    await emit(scene.id + ".svg", scenes.renderReportScene(scene.id));
  return paths;
}
