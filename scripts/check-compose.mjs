/** Validate both public launch commands without starting containers or touching their data. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { composeFiles } from "./start.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
function config(mode, hostTools = "-") {
  assert.equal(scripts[mode], "node scripts/start.mjs " + mode);
  return JSON.parse(
    execFileSync("docker", [...composeFiles(mode), "config", "--format", "json"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, REGARDLESS_DETECTED_HOST_AI: hostTools },
    }),
  );
}

const dev = config("dev");
const start = config("start");
assert.equal(dev.name, "regardless");
assert.equal(start.name, dev.name);
assert.equal(start.volumes["db-data"].name, "regardless_db-data");
assert.deepEqual(dev.volumes, start.volumes);
assert.deepEqual(dev.services.db, start.services.db);
assert.ok(start.services.db.volumes.some(({ source, target }) => source === "db-data" && target === "/var/lib/postgresql/data"));
assert.equal(dev.services.app.environment.DATABASE_URL, start.services.app.environment.DATABASE_URL);
assert.equal(dev.services.app.build.target, "development");
assert.equal(start.services.app.build.target, "production");
assert.ok(dev.services.app.volumes.some(({ type, target }) => type === "bind" && target === "/app/src"));
assert.ok(dev.services.app.volumes.some(({ type, target, read_only }) => type === "bind" && target === "/app/scripts" && read_only === true));
assert.ok(!start.services.app.volumes.some(({ type }) => type === "bind"));
const inventory = "host-claude-code,host-codex-cli";
const withTools = config("start", inventory);
assert.deepEqual(withTools.services.db, start.services.db);
assert.deepEqual(withTools.volumes, start.volumes);
assert.equal(withTools.services.app.environment.REGARDLESS_DETECTED_HOST_AI, inventory);
assert.equal(start.services.app.environment.REGARDLESS_DETECTED_HOST_AI, "-");
assert.deepEqual(withTools.services.app.volumes, start.services.app.volumes);
console.log("Both modes use the same regardless_db-data PostgreSQL volume.");
