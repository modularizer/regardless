/** Host setup for a dedicated Groq key. Reads a hidden terminal prompt and stores only in ignored .env. */
import { constants } from "node:fs";
import { lstat, mkdtemp, open, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readHostEnv } from "./host-env.mjs";
import { groqKeyPage, maybeOpenGroq } from "./open-groq.mjs";

const variable = "REGARDLESS_GROQ_API_KEY";
const model = "openai/gpt-oss-20b";
const validKey = key => typeof key === "string" && /^[A-Za-z0-9_-]{20,512}$/.test(key);
const exitCode = (error) => error && typeof error === "object" ? error.code : undefined;
const maxEnvBytes = 65_536;

export async function verifyGroqKey(key, transport = fetch) {
  if (!validKey(key)) throw new Error("Paste the API key Groq generated, not the key’s name.");
  const response = await transport("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000), redirect: "error", cache: "no-store",
  }).catch(() => null);
  if (!response) throw new Error("Couldn’t reach Groq. The key was not saved.");
  if (response.status === 401 || response.status === 403) throw new Error("Groq didn’t accept this key. Nothing was saved.");
  if (!response.ok || !response.body) throw new Error("Groq couldn’t verify the key. Nothing was saved.");
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let body = "", size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 262_144) throw new Error("Groq returned an unexpected response. Nothing was saved.");
      body += decoder.decode(chunk.value, { stream: true });
    }
  } catch { throw new Error("Groq returned an unexpected response. Nothing was saved."); }
  finally { await reader.cancel().catch(() => {}); }
  let result;
  try { result = JSON.parse(body + decoder.decode()); }
  catch { throw new Error("Groq returned an unexpected response. Nothing was saved."); }
  if (!Array.isArray(result?.data) || !result.data.some(item => item?.id === model))
    throw new Error("This key doesn’t have access to GPT-OSS 20B. Nothing was saved.");
}

export async function saveGroqKey(key, cwd = process.cwd()) {
  if (!validKey(key)) throw new Error("Invalid key.");
  const target = join(cwd, ".env");
  let before, previous = "";
  try {
    const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      before = await file.stat();
      if (!before.isFile() || before.size > maxEnvBytes) throw new Error("The existing .env is not a usable regular file.");
      previous = await file.readFile("utf8");
      if (Buffer.byteLength(previous) > maxEnvBytes) throw new Error("The existing .env is too large.");
    } finally { await file.close(); }
  } catch (error) {
    if (exitCode(error) !== "ENOENT") throw error;
  }
  const newline = previous.includes("\r\n") ? "\r\n" : "\n";
  const keys = new RegExp("^[\\t ]*(?:export[\\t ]+)?" + variable + "[\\t ]*=.*$", "m");
  const lines = previous.split(/\r?\n/);
  let found = false;
  const updated = lines.flatMap(line => {
    if (!keys.test(line)) return [line];
    if (found) return [];
    found = true;
    return [variable + "=" + key];
  });
  if (!found) {
    if (updated.at(-1) === "") updated.pop();
    updated.push(variable + "=" + key);
  }
  const next = updated.join(newline).replace(/[\r\n]+$/, "") + newline;
  // .env.* is excluded from both Git and the Docker build context.
  const work = await mkdtemp(join(cwd, ".env.groq-"));
  try {
    const staged = join(work, "host.env");
    const file = await open(staged, "wx", 0o600);
    try { await file.writeFile(next); await file.sync(); } finally { await file.close(); }
    const latest = await lstat(target).catch(error => { if (exitCode(error) === "ENOENT") return undefined; throw error; });
    if ((before && (!latest?.isFile() || before.ino !== latest.ino || before.dev !== latest.dev ||
      before.size !== latest.size || before.mtimeMs !== latest.mtimeMs)) || (!before && latest))
      throw new Error(".env changed while this was running. Try again so the other edit is preserved.");
    await rename(staged, target);
  } finally { await rm(work, { recursive: true, force: true }); }
}

export function readHidden(input = process.stdin, output = process.stdout, allowSkip = false) {
  return new Promise((resolveKey, reject) => {
    const wasRaw = input.isRaw;
    let key = "";
    function finish(error) {
      input.off("data", read);
      input.off("end", stop);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\n");
      if (error) reject(error);
      else resolveKey(key.trim());
    }
    const stop = () => {
      const error = new Error("Cancelled. Nothing was saved.");
      error.code = "GROQ_SETUP_CANCELLED";
      finish(error);
    };
    function read(data) {
      for (const char of data.toString("ascii")) {
        if (char === "\x03") { stop(); break; }
        if (char === "\x04") { if (allowSkip) finish(); else stop(); break; }
        if (char === "\n" || char === "\r") { finish(); break; }
        if (char === "\x7f" || char === "\b") key = key.slice(0, -1);
        else if (/[A-Za-z0-9_-]/.test(char) && key.length < 512) key += char;
      }
    }
    input.setRawMode(true);
    input.on("data", read);
    input.once("end", stop);
    output.write(allowSkip ? "Paste your Groq key here (hidden), or press Enter to skip: " : "Paste the new Groq key (hidden), then press Enter: ");
    input.resume();
  });
}

/** Offer key setup when needed, before Docker takes stdin. Only the browser opening is one-time. */
export async function maybeConfigureGroqAtStartup({
  cwd = process.cwd(), env = process.env,
  input = process.stdin, output = process.stdout,
  openPage = maybeOpenGroq, readKey = readHidden, verify = verifyGroqKey, save = saveGroqKey,
} = {}) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function" || env.CI) return false;
  let file;
  try { file = readHostEnv(join(cwd, ".env")); } catch { return false; }
  const setting = name => env[name] ?? file[name];
  if (setting("REGARDLESS_OPEN_GROQ") === "0" || [setting(variable), setting("GROQ_API_KEY")].some(key => key?.trim())) return false;
  output.write("Optional Groq setup: create or copy a key from " + groqKeyPage + ".\n");
  void Promise.resolve().then(() => openPage({ cwd, env })).catch(() => {});
  for (let attempt = 0; attempt < 3; attempt++) {
    const key = await readKey(input, output, true);
    if (!key) {
      output.write("Starting Regardless without Groq.\n");
      return false;
    }
    try { await verify(key); }
    catch {
      output.write("Groq couldn’t verify the key. Try again, or press Enter to skip.\n");
      continue;
    }
    try { await save(key, cwd); }
    catch {
      output.write("Couldn’t save the key to the host’s .env. Starting Regardless without it.\n");
      return false;
    }
    output.write("Groq key verified and saved in your private .env. Starting Regardless.\n");
    return true;
  }
  output.write("Starting Regardless without Groq. No key was saved.\n");
  return false;
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error("Run npm run configure:groq in an interactive terminal, or set REGARDLESS_GROQ_API_KEY in your host’s private .env.");
  console.log("1. Open " + groqKeyPage + " and sign in.\n2. Choose Create API Key and name it Regardless.\n3. Copy the key from Groq and paste it below. Do not paste it into chat.");
  void maybeOpenGroq({ env: { ...process.env, REGARDLESS_OPEN_GROQ: "1", REGARDLESS_GROQ_API_KEY: "", GROQ_API_KEY: "" } }).catch(() => {});
  const key = await readHidden();
  await verifyGroqKey(key);
  await saveGroqKey(key);
  console.log("Groq key verified and saved in your private .env. Use the same npm launch command to restart Regardless.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : "Groq setup failed. Nothing was saved.");
    process.exitCode = 1;
  });
}
