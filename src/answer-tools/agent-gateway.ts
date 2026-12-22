/** Dedicated loopback origin for a Cloudflare tunnel. Never proxies viewer, UI, or save routes. */
import { createServer, request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { agentIdentityConfigured, authenticateAgent } from "./agent-identity.js";
import { agentCredentialDirectory } from "./agent-live-credentials.js";
import { visualGetMaxBytes } from "./visual-get.js";
import { requestRemoteAccess } from "../server/remote-password.js";
import { outfitBotGrant } from "./bot-outfit-auth.js";

if (!agentCredentialDirectory() && !agentIdentityConfigured()) throw new Error("Configure valid named agent credentials or a distinct strong legacy agent token.");
const gatewayPort = Number(process.env.REGARDLESS_AGENT_PORT ?? 3001);
const appPort = Number(process.env.REGARDLESS_APP_PORT ?? 3000);
if (![gatewayPort, appPort].every((p) => Number.isInteger(p) && p >= 1024 && p <= 65535) || gatewayPort === appPort)
  throw new Error("Choose distinct valid app and gateway ports.");
const paths = new Map([
  ["/componentCatalog", "GET"],
  ["/agentCapabilities", "GET"],
  ["/agentTool", "POST"],
  ["/agentCheckout", "POST"],
  ["/agentAccessExchange", "GET"],
  ["/agentBoardPublish", "POST"],
  ["/agentVisual", "POST"],
  ["/mcp", "POST"],
  ["/botOutfits", "POST"],
]);
const maxBytes = 64 * 1024;
let inflight = 0;
async function forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const fail = (status: number, error: string) => {
    res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json" });
    res.end(JSON.stringify({ error }));
  };
  if (req.headers.origin !== undefined) {
    fail(403, "Only server-side agent requests are accepted.");
    return;
  }
  const visualGet = req.method === "GET" && req.url?.startsWith("/agentVisual?");
  if (
    !req.url ||
    (!visualGet && paths.get(req.url) !== req.method && !(req.url === "/mcp" && (req.method === "GET" || req.method === "DELETE")))
  ) {
    fail(404, "Agent route not found.");
    return;
  }
  if (visualGet && Buffer.byteLength(req.url) > visualGetMaxBytes) {
    fail(414, "Agent render URL is too long; use POST.");
    return;
  }
  const authorization = req.headers.authorization;
  const outfitRoute = req.url === "/botOutfits";
  if (outfitRoute) {
    if (!outfitBotGrant(authorization)) {
      fail(403, "Outfit bot access is not enabled or authorized.");
      return;
    }
  } else if (!authenticateAgent(authorization)) {
    fail(403, "Agent gateway token required.");
    return;
  }
  // A tunnel connects to this server over loopback, so its socket cannot identify the real client.
  const exchanging=req.url==="/agentAccessExchange";
  const access=requestRemoteAccess(req.headers,exchanging);
  if(!access.allowed || exchanging && !access.session) {
    fail(401, exchanging ? "Send a valid unused one-time code in X-Regardless-Access." :
      "Send an access password or redeemed session in X-Regardless-Access alongside your agent key.");
    return;
  }
  if(exchanging){
    res.writeHead(200,{"Cache-Control":"no-store","Content-Type":"application/json"});
    res.end(JSON.stringify({session:access.session,expiresInSeconds:28_800}));
    return;
  }
  if (req.method === "POST" && req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    fail(415, "Expected JSON.");
    return;
  }
  if (inflight >= 8) {
    fail(429, "Agent gateway busy.");
    return;
  }
  if (Number(req.headers["content-length"]) > maxBytes) {
    fail(413, "Agent request too large.");
    return;
  }
  inflight++;
  let counted = true;
  const done = () => {
    if (counted) {
      counted = false;
      inflight--;
    }
  };
  res.on("close", done);
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    if (req.method === "POST")
      for await (const value of req.iterator({ destroyOnReturn: false })) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array);
        bytes += chunk.length;
        if (bytes > maxBytes) {
          req.resume();
          fail(413, "Agent request too large.");
          return;
        }
        chunks.push(chunk);
      }
    if (res.destroyed) return;
    const upstream = request(
      {
        hostname: "127.0.0.1",
        port: appPort,
        path: req.url,
        method: req.method,
        agent: false,
        signal: AbortSignal.timeout(req.url === "/mcp" || req.url === "/agentTool" ? 25_000 : 15_000),
        headers: {
          Authorization: authorization!,
          "X-Regardless-Local": "1",
          ...(req.method === "POST" ? { "Content-Type": "application/json", "Content-Length": String(bytes) } : {}),
          ...(typeof req.headers["x-regardless-board-id"] === "string"
            ? { "X-Regardless-Board-ID": req.headers["x-regardless-board-id"] }
            : {}),
          ...(typeof req.headers["x-regardless-board-key"] === "string"
            ? { "X-Regardless-Board-Key": req.headers["x-regardless-board-key"] }
            : {}),
          ...(typeof req.headers["mcp-protocol-version"] === "string"
            ? { "MCP-Protocol-Version": req.headers["mcp-protocol-version"] }
            : {}),
        },
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, {
          ...(answer.headers.allow ? { Allow: answer.headers.allow } : {}),
          "Content-Type": answer.headers["content-type"] ?? "application/octet-stream",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        });
        answer.on("error", () => res.destroy());
        answer.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) fail(502, "The local Regardless app is unavailable.");
      else res.destroy();
    });
    res.on("close", () => upstream.destroy());
    upstream.end(Buffer.concat(chunks, bytes));
  } catch {
    if (!res.headersSent) fail(400, "Could not read the agent request.");
    else res.destroy();
  }
}
const gateway = createServer((req, res) => {
  forward(req, res).catch(() => res.destroy());
});
gateway.requestTimeout = 20000;
gateway.headersTimeout = 10000;
gateway.listen(gatewayPort, "127.0.0.1", () => console.log("Regardless agent gateway bound to loopback port " + gatewayPort + "."));
