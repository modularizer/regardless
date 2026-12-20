import { startClaudeAskBridge } from "./claude-ask-bridge.mjs";

let connection = Promise.resolve(null);
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  const bridge = await connection.catch(() => null);
  await bridge?.close();
  if (process.connected) process.disconnect();
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
process.once("disconnect", () => void stop());

process.once("message", async ({ executable, options, address }) => {
  if (!process.connected || closing) return;
  connection = startClaudeAskBridge(executable, { ...options, reuseSetting: address });
  try {
    const bridge = await connection;
    if (!closing && process.connected) process.send({ address: bridge?.setting ?? null });
    if (!bridge) void stop();
  } catch {
    if (!closing && process.connected) process.send({ address: null });
    void stop();
  }
});
