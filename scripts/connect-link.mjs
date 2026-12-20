/** Create a private connection link that lets a static client authenticate to this host. */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openQrPage, renderTerminalQr } from "./qr-render.mjs";

const kinds = new Set(["weather", "personal", "wardrobe", "trails", "webcam", "raster", "report", "checkin", "layout"]);
const modes = new Set(["upload", "download", "both"]);
const profileId = /^(?:self-hosted|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const router = fileURLToPath(new URL("..", import.meta.url));

function secureSite(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("Use a static site URL without credentials, query or fragment.");
  return url;
}

function hubOrigin(value) {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error("Use the hub HTTPS origin (loopback HTTP is allowed) without a path.");
  return url.origin;
}

/** Build the link and the host environment entries. The token lives only in the URL fragment. */
export function createConnectionLink(options, token = randomBytes(32).toString("base64url")) {
  const site = secureSite(options.site ?? "http://127.0.0.1:4173");
  const host = hubOrigin(options.host ?? "http://127.0.0.1:3000");
  const kind = options.kind ?? "weather";
  const mode = options.mode ?? "both";
  const access = options.access ?? "access";
  if (!["access", "admin"].includes(access)) throw new Error("Use access admin or access.");
  if (!kinds.has(kind)) throw new Error("Use a supported connection kind: " + [...kinds].join(", ") + ".");
  if (!modes.has(mode)) throw new Error("Use mode upload, download or both.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Use a 32-byte base64url token.");
  const digest = createHash("sha256").update(token, "ascii").digest("hex");
  const browserProfile = options.browserProfile ?? "self-hosted";
  const hostProfile = options.profile ?? "self-hosted";
  if (kind !== "weather" && (!profileId.test(browserProfile) || !profileId.test(hostProfile)))
    throw new Error("Use valid browser and host profile IDs.");
  const env =
    access === "admin"
      ? { REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256: digest }
      : kind === "weather"
        ? {
            REGARDLESS_SYNC_TOKEN_SHA256: digest,
            REGARDLESS_SYNC_ORIGIN: site.origin,
            REGARDLESS_SYNC_MODE: mode,
          }
        : {
            REGARDLESS_PERSONAL_SYNC_TOKEN_SHA256: digest,
            REGARDLESS_PERSONAL_SYNC_ORIGIN: site.origin,
            REGARDLESS_PERSONAL_SYNC_MODE: mode,
            REGARDLESS_PERSONAL_SYNC_HOST_PROFILE: hostProfile,
            REGARDLESS_PERSONAL_SYNC_BROWSER_PROFILE: browserProfile,
            ...(["webcam", "raster"].includes(kind)
              ? { [kind === "webcam" ? "REGARDLESS_WEBCAM_SYNC" : "REGARDLESS_RASTER_SYNC"]: "1" }
              : {}),
            ...(kind === "layout" ? { REGARDLESS_HOME_LAYOUT_SYNC: "1" } : {}),
          };
  const base = new URL("browser-weather-sync.html", site.href.endsWith("/") ? site.href : site.href + "/");
  const fragment = new URLSearchParams({ server: host, token, access });
  if (access === "access") {
    fragment.set("mode", mode);
    fragment.set("kind", kind);
    if (kind !== "weather") fragment.set("profile", browserProfile);
  }
  base.hash = fragment.toString();
  return { link: base.href, token, env };
}

/** Update only these keys in a dotenv file, keeping unrelated lines and private permissions. */
export function writeEnvFile(path, entries) {
  mkdirSync(dirname(path), { recursive: true });
  const lock = openSync(path + ".lock", "wx", 0o600);
  const temp = path + "." + randomBytes(8).toString("hex");
  try {
    let current = "";
    try {
      current = readFileSync(path, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    let next = current;
    for (const [key, value] of Object.entries(entries)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(key) || !/^[A-Za-z0-9_:/.=+-]+$/.test(value))
        throw new Error("Invalid environment entry for " + key + ".");
      const pattern = new RegExp("^([ \\t]*(?:export[ \\t]+)?" + key + "[ \\t]*=)[^\\r\\n]*", "gm");
      const line = key + "=" + value;
      next = pattern.test(next) ? next.replace(pattern, () => line) : next + (next && !next.endsWith("\n") ? "\n" : "") + line + "\n";
      pattern.lastIndex = 0;
    }
    writeFileSync(temp, next, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    closeSync(lock);
    try {
      unlinkSync(temp);
    } catch {
      // Best-effort cleanup of the private temporary file.
    }
    unlinkSync(path + ".lock");
  }
}

export function parseArgs(argv) {
  const options = { env: join(router, ".env"), open: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--open") {
      options.open = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error("Missing value for " + arg + ".");
    if (arg === "--site") options.site = value;
    else if (arg === "--server" || arg === "--host") options.host = value;
    else if (arg === "--access") options.access = value;
    else if (arg === "--mode") options.mode = value;
    else if (arg === "--kind") options.kind = value;
    else if (arg === "--profile") options.profile = value;
    else if (arg === "--browser-profile") options.browserProfile = value;
    else if (arg === "--env") options.env = value;
    else throw new Error("Unknown option " + arg + ".");
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = createConnectionLink(options);
    writeEnvFile(options.env, result.env);
    console.log("Connection link (contains a private token, do not share it):\n" + result.link);
    console.log("Scan this QR code in the Regardless client:\n" + renderTerminalQr(result.link));
    if (options.open) openQrPage(result.link);
    console.log("Saved the matching token hashes in " + options.env + ". Restart the host to apply them.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not create the connection link.");
    process.exitCode = 1;
  }
}
