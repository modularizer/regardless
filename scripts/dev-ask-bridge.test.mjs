import { mkdtemp, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it } from "vitest";
import { watchHostAskBridge } from "./dev-ask-bridge.mjs";

const fixture = `
import { createServer } from "node:http";
import { label } from "../public/home-ask-model-input.js";
process.once("message", ({ address }) => {
  const [port, key] = (address ?? "0:" + "a".repeat(64)).split(":");
  const app = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer " + key) { res.writeHead(403);res.end();return; }
    res.end(JSON.stringify({ label, pid: process.pid }));
  });
  app.listen(Number(port), "127.0.0.1", () => process.send({ address: app.address().port + ":" + key }));
  process.on("SIGTERM", () => { app.close(() => process.disconnect()); app.closeAllConnections(); });
});
`;

it("restarts the host worker on an atomic file save and keeps the address and authorization", async () => {
  const root = await mkdtemp(join(tmpdir(), "regardless-dev-worker-"));
  let bridge;
  try {
    await mkdir(join(root, "scripts"));
    await mkdir(join(root, "public"));
    await writeFile(join(root, "package.json"), '{"type":"module"}');
    await writeFile(join(root, "scripts", "dev-ask-bridge-worker.mjs"), fixture);
    const prompt = join(root, "public", "home-ask-model-input.js");
    await writeFile(prompt, 'export const label = "original";\n');
    const logs = [];
    bridge = await watchHostAskBridge("/fixture/claude", {}, { root, log: message => logs.push(message) });
    expect(bridge).not.toBeNull();
    const [port, key] = bridge.setting.split(":");
    const url = "http://127.0.0.1:" + port;
    const read = () => fetch(url, { headers: { authorization: "Bearer " + key } }).then(r => r.json());
    const first = await read();
    expect(first.label).toBe("original");
    const staged = join(root, "public", ".updated");
    await writeFile(staged, 'export const label = "updated";\n');
    await rename(staged, prompt);
    let next;
    for (let i = 0; i < 50; i++) {
      next = await read().catch(() => null);
      if (next?.label === "updated") break;
      await delay(80);
    }
    expect(next?.label).toBe("updated");
    expect(next.pid).not.toBe(first.pid);
    expect(logs).toContain("Reloaded host Ask bridge.");
    expect((await fetch(url)).status).toBe(403);
    await bridge.close();
    bridge = null;
    await expect(fetch(url)).rejects.toThrow();
  } finally {
    await bridge?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 9_000);
