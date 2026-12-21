/** Server discovery and OTP authentication, without page navigation or stored credentials. */
const serversKey = "regardless.servers.v1";

export function readServers() {
  try {
    const list = JSON.parse(localStorage.getItem(serversKey) ?? "[]");
    return Array.isArray(list) ? list.filter((value) => typeof value === "string") : [];
  } catch {
    return [];
  }
}
export function saveServer(origin) {
  try {
    const list = [...new Set([origin, ...readServers()])].slice(0, 12);
    localStorage.setItem(serversKey, JSON.stringify(list));
  } catch {
    // A private browser can deny storage; the current connection still works.
  }
}
export function linkParts(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const data = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.search);
  const server = data.get("server") ?? data.get("host");
  const token = data.get("token");
  if (!server || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const origin = new URL(server).origin;
    if (!["http:", "https:"].includes(new URL(origin).protocol)) return null;
    if (new URL(origin).protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)) return null;
    return {
      server: origin,
      token,
      access: data.get("access") ?? "access",
      kind: data.get("kind") ?? "weather",
      mode: data.get("mode") ?? "both",
      profile: data.get("profile") ?? undefined,
    };
  } catch {
    return null;
  }
}
export async function tunnelServer() {
  try {
    const response = await fetch(new URL("./tunnel.json", document.baseURI), {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data?.server !== "string" || !data.server) return null;
    const url = new URL(data.server);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}
export async function online(origin) {
  try {
    const response = await fetch(origin.replace(/\/$/, "") + "/connectionStatus", {
      mode: "cors",
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data?.service === "regardless";
  } catch {
    return false;
  }
}
async function pairingId(server, value) {
  const bytes = new TextEncoder().encode(server + "\0" + value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function rememberPairing(server, value) {
  const id = await pairingId(server, value);
  try {
    const list = JSON.parse(localStorage.getItem("regardless.tunnel.paired.v1") ?? "[]");
    const next = [...new Set([...(Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []), id])].slice(-24);
    localStorage.setItem("regardless.tunnel.paired.v1", JSON.stringify(next));
  } catch {
    /* Pairing still works for this page load. */
  }
}
export async function pairWithOtp(server, raw, token) {
  const otp = raw.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(otp)) throw new Error("Enter the 6-digit code from Google Authenticator.");
  const response = await fetch(server.replace(/\/$/, "") + "/tunnelPair", {
    method: "POST",
    mode: "cors",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ otp, ...(token ? { token } : {}) }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => null);
  const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : "Pairing failed.";
  if (!response.ok) throw new Error(message);
  const issued = token ?? (data && typeof data === "object" && "token" in data && typeof data.token === "string" ? data.token : "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(issued)) throw new Error("The server did not return a valid access token.");
  await rememberPairing(server, issued);
  return issued;
}
export function tunnelNameOrigin(raw) {
  let text = raw.trim();
  if (!text || /\s/.test(text) || text.length > 200) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Authenticate first, report the connection immediately, then transfer in place. */
export async function connectInPlace(input, { pair = pairWithOtp, sync = syncCurrentPage, connected = () => {} } = {}) {
  const token = await pair(input.server, input.otp, input.token);
  saveServer(input.server);
  connected({ server: input.server });
  return sync({
    server: input.server,
    token,
    kind: input.kind ?? "weather",
    mode: input.mode ?? "both",
    ...(input.profile ? { profile: input.profile } : {}),
  });
}
async function syncCurrentPage(input) {
  const response = await fetch(new URL("./connectWeatherServer", document.baseURI), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-regardless-local": "1" },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : "Connected, but saved weather could not sync.");
  return result;
}
