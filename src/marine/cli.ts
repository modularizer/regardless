/** Explicit owner command. There is no marine scheduler or implicit capture. */
import { Database } from "../storage/database.js";
import { captureMarineForecast, captureNoaaMarine, getMarineCapture, listMarineCaptures } from "./archive.js";
import { noaaMarineProducts } from "./providers.js";

const usage =
  "Usage: npm run marine -- forecast LAT LON [DAYS] | noaa STATION YYYY-MM-DD PRODUCT | list-forecast LAT LON | list-noaa STATION [PRODUCT] | read CAPTURE_ID";
async function main(args: string[]) {
  const [command, a, b, c] = args;
  if (args.length > 4 || !command || !a) throw new Error(usage);
  const db = new Database(process.env.DATABASE_URL ?? "");
  try {
    const output = await (async () => {
      switch (command) {
        case "forecast":
          if (b)
            return captureMarineForecast(db, {
              latitude: Number(a),
              longitude: Number(b),
              ...(c === undefined ? {} : { days: Number(c) }),
            });
          break;
        case "noaa": {
          const product = noaaMarineProducts.find((value) => value === c);
          if (b && product) return captureNoaaMarine(db, { station: a, date: b, product });
          break;
        }
        case "list-forecast":
          if (b && !c) return listMarineCaptures(db, { source: "open-meteo-marine", latitude: Number(a), longitude: Number(b) });
          break;
        case "list-noaa": {
          const product = noaaMarineProducts.find((value) => value === b);
          if (!c && (!b || product)) return listMarineCaptures(db, { source: "noaa-coops", station: a, ...(product ? { product } : {}) });
          break;
        }
        case "read":
          if (!b && !c) return getMarineCapture(db, a);
          break;
      }
      throw new Error(usage);
    })();
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await db.close();
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : "Marine command failed.");
  process.exitCode = 1;
});
