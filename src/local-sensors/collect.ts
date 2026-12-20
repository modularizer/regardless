/** Operator-owned scheduled collection for already configured LAN devices. */
import { Database } from "../storage/database.js";
import { listThermostats, readThermostat } from "../thermostat/local.js";
import { listHomeAssistant, readHomeAssistant } from "../home-assistant/local.js";
const db = new Database(process.env.DATABASE_URL ?? "");
let captured = 0,
  failed = 0;
try {
  const [thermostats, sensors] = await Promise.all([listThermostats(db), listHomeAssistant(db)]);
  for (const source of thermostats) {
    try {
      await readThermostat(db, source.id);
      captured++;
    } catch {
      failed++;
      console.error("Could not read saved thermostat " + source.id);
    }
  }
  for (const source of sensors) {
    try {
      await readHomeAssistant(db, source.id);
      captured++;
    } catch {
      failed++;
      console.error("Could not read saved Home Assistant sensor " + source.id);
    }
  }
} finally {
  await db.close();
}
console.log(JSON.stringify({ captured, failed }));
if (failed) process.exitCode = 1;
