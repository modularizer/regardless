/** Read host launcher settings without depending on Node's newer dotenv CLI APIs. Docker still loads .env for the app. */
import { readFileSync } from "node:fs";
import * as util from "node:util";

function closingQuote(value, quote) {
  for (let i = 0; i < value.length; i++) {
    if (quote === '"' && value[i] === "\\") i++;
    else if (value[i] === quote) return i;
  }
  return -1;
}

export function parseHostEnv(source, parse = util.parseEnv) {
  if (typeof parse === "function") return parse(source);
  const env = Object.create(null);
  // Host settings are literal. Docker Compose remains responsible for Compose interpolation.
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const [, key, raw] = match;
    const quote = raw[0];
    if (!["'", '"', "`"].includes(quote)) {
      env[key] = raw.split("#", 1)[0].trim();
      continue;
    }
    let value = raw.slice(1);
    let end = closingQuote(value, quote);
    while (end === -1 && i + 1 < lines.length) {
      value += "\n" + lines[++i];
      end = closingQuote(value, quote);
    }
    if (end === -1) throw new Error("Unclosed quoted .env value.");
    env[key] = value.slice(0, end).replace(/\\n/g, quote === '"' ? "\n" : "\\n");
  }
  return env;
}

export function readHostEnv(path) {
  try {
    return parseHostEnv(readFileSync(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}
