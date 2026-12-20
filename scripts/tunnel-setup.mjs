/** Configure the existing Cloudflare tunnel location and Google Authenticator pairing secret. */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeEnvFile } from "./connect-link.mjs";
import { readHostEnv } from "./host-env.mjs";
import { base32Secret } from "./totp.mjs";
import { renderTerminalQr } from "./qr-render.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

export async function setupTunnel({
  host,
  token,
  envFile = join(root, ".env"),
  publicFile = join(root, "public", "tunnel.json"),
  env = process.env,
} = {}) {
  let origin;
  try {
    const url = new URL(host ?? "");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.origin !== String(host).replace(/\/$/, "") || !(url.protocol === "https:" || (url.protocol === "http:" && local)))
      throw new Error("host");
    origin = url.origin;
  } catch {
    throw new Error("Use an HTTPS tunnel origin, for example --host https://weather.example.com.");
  }
  let existing = {};
  try {
    existing = readHostEnv(envFile);
  } catch {
    /* Start a new env file. */
  }
  const previous = existing.REGARDLESS_TUNNEL_TOTP_SECRET?.trim();
  const secret = previous || base32Secret();
  const tunnelToken = token ?? env.REGARDLESS_TUNNEL_TOKEN?.trim() ?? existing.REGARDLESS_TUNNEL_TOKEN?.trim();
  const updates = {
    REGARDLESS_TUNNEL_HOSTNAME: origin,
    REGARDLESS_TUNNEL_TOTP_SECRET: secret,
    ...(tunnelToken ? { REGARDLESS_TUNNEL_TOKEN: tunnelToken } : {}),
  };
  await writeEnvFile(envFile, updates);
  await writeFile(publicFile, JSON.stringify({ server: origin, pairing: "totp" }, null, 2) + "\n");
  const otpauth =
    "otpauth://totp/" +
    encodeURIComponent("Regardless") +
    ":" +
    encodeURIComponent(new URL(origin).host) +
    "?secret=" +
    encodeURIComponent(secret) +
    "&issuer=Regardless&algorithm=SHA1&digits=6&period=30";
  return { origin, secret, otpauth, tunnelTokenConfigured: !!tunnelToken, envFile, publicFile };
}

async function main(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--host") options.host = argv[++i];
    else if (argv[i] === "--token-file") {
      const file = argv[++i];
      if (!file) throw new Error("--token-file needs a path.");
      options.token = (await readFile(resolve(file), "utf8")).trim();
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(
        "Usage: npm run tunnel:setup -- --host https://weather.example.com [--token-file PATH]\nToken can also come from REGARDLESS_TUNNEL_TOKEN. Never pass a token on the command line.",
      );
      return;
    } else throw new Error("Unknown option: " + argv[i]);
  }
  if (!options.host) throw new Error("Set the public tunnel URL with --host https://weather.example.com.");
  const result = await setupTunnel(options);
  console.log("Tunnel location saved in public/tunnel.json: " + result.origin);
  console.log("Scan this QR code in Google Authenticator:\n" + renderTerminalQr(result.otpauth));
  console.log("Or open this otpauth URL:\n" + result.otpauth);
  if (!result.tunnelTokenConfigured) console.log("No tunnel token was saved. Set REGARDLESS_TUNNEL_TOKEN in .env or pass --token-file.");
  console.log("Then run: docker compose --profile tunnel up -d cloudflared");
  console.log("Commit and push public/tunnel.json so the GitHub Pages client knows the server location.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
