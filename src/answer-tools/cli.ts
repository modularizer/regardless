/** Trusted operator entry point used by agent tools without credentials in a web page. */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { Database } from "../storage/database.js";
import { historicalAnswer } from "./history.js";
import { answerTool, answeringTools } from "./dispatch.js";
import { importSnowOutcomes } from "./snow.js";
const [command, path] = process.argv.slice(2);
async function main() {
  if (command === "list") {
    console.log(JSON.stringify(answeringTools, null, 2));
    return;
  }
  if (!path || !(command === "outfit" || command === "snow" || command === "history" || command === "import-snow"))
    throw new Error("Use list, history FILE, outfit FILE, snow FILE, or import-snow FILE.");
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  let input: unknown;
  try {
    const stats = await file.stat(),
      max = 256 * 1024;
    if (!stats.isFile() || stats.size > max) throw new Error("Choose a regular JSON file under 256 KiB.");
    const data = Buffer.alloc(max + 1);
    let size = 0;
    while (size < data.length) {
      const { bytesRead } = await file.read(data, size, data.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > max) throw new Error("Argument file exceeds 256 KiB.");
    input = JSON.parse(data.subarray(0, size).toString("utf8"));
  } finally {
    await file.close();
  }
  if (command === "history") {
    console.log(JSON.stringify(await historicalAnswer(input), null, 2));
    return;
  }
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    const result = command === "import-snow" ? await importSnowOutcomes(db, input) : await answerTool(db, command, input);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Answer tool failed.");
  process.exitCode = 1;
});
