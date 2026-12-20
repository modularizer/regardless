/** Render scannable QR codes as terminal blocks, inline SVG, or a local HTML page. */
import qrcode from "qrcode-generator";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function qrMatrix(text, errorCorrection = "M") {
  const qr = qrcode(0, errorCorrection);
  qr.addData(String(text), "Byte");
  qr.make();
  const count = qr.getModuleCount();
  return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => qr.isDark(row, col)));
}

/** Use half-height Unicode blocks so a terminal QR fits in a normal window. */
export function renderTerminalQr(text, quiet = 4) {
  const matrix = qrMatrix(text);
  const size = matrix.length + quiet * 2;
  const dark = (row, col) => {
    const y = row - quiet,
      x = col - quiet;
    return y >= 0 && y < matrix.length && x >= 0 && x < matrix.length && matrix[y][x];
  };
  const lines = [];
  for (let row = 0; row < size; row += 2) {
    let line = "";
    for (let col = 0; col < size; col++) {
      const top = dark(row, col),
        bottom = row + 1 < size && dark(row + 1, col);
      line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export function qrSvg(text, size = 280, margin = 4) {
  const matrix = qrMatrix(text);
  const count = matrix.length;
  const total = count + margin * 2;
  let path = "";
  for (let row = 0; row < count; row++)
    for (let col = 0; col < count; col++) if (matrix[row][col]) path += `M${col + margin} ${row + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" role="img" aria-label="QR code"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

function writeQrPage(folderName, html, open) {
  const folder = join(tmpdir(), folderName);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(join(folder, "index.html"), html, { mode: 0o600 });
  if (open) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const args = process.platform === "win32" ? ["/c", "start", "", folder] : [folder];
    try {
      const child = spawn(opener, args, { stdio: "ignore", detached: true });
      child.on("error", () => {});
      child.unref();
    } catch {
      /* Opening a browser is optional; the terminal QR still works. */
    }
    setTimeout(() => {
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch {
        /* Already removed. */
      }
    }, 120_000).unref();
  }
  return { file: folder, html };
}

/** Write a self-contained local QR page (no external requests) and open it in the default browser. */
export function openQrPage(text, { title = "Scan to connect Regardless", filename = "regardless-connect-qr", open = true } = {}) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeXml(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101b29;color:#edf3f8;font:16px system-ui,sans-serif}main{padding:2rem;text-align:center;max-width:min(92vw,34rem);background:#1c2d40;border:1px solid #afc5da38;border-radius:1rem}h1{font-size:1.3rem;margin:0 0 1rem}svg{max-width:100%;height:auto;background:#fff;border-radius:.6rem}code{display:block;margin-top:1rem;word-break:break-all;font:12px ui-monospace,monospace;color:#b3c4d4}</style>
</head><body><main><h1>${escapeXml(title)}</h1>${qrSvg(text, 320)}<code>${escapeXml(text)}</code></main></body></html>
`;
  return writeQrPage(filename, html, open);
}

/** Write one local page with the Google Authenticator QR and the connection-link QR. */
export function openSetupPage(otpauth, link, { title = "Regardless server setup", filename = "regardless-setup-qr", open = true } = {}) {
  let manual = "";
  try {
    const parsed = new URL(otpauth);
    const secret = parsed.searchParams.get("secret") ?? "";
    const account = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    if (secret)
      manual = `<p class="manual">If scanning fails, add the key by hand in Google Authenticator:<br>Account: <strong>${escapeXml(account)}</strong><br>Key: <span class="key">${escapeXml(secret)}</span></p>`;
  } catch {
    /* Keep the QR even if the URI cannot be parsed for manual display. */
  }
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeXml(title)}</title>
<style>body{margin:0;padding:2rem;background:#101b29;color:#edf3f8;font:16px system-ui,sans-serif;display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}section{background:#1c2d40;border:1px solid #afc5da38;border-radius:1rem;padding:1.25rem;text-align:center}h2{margin:.1rem 0 .8rem;font-size:1.15rem}svg{background:#fff;border-radius:.6rem;max-width:100%;height:auto}code{display:block;word-break:break-all;color:#b3c4d4;font-size:11px;margin-top:.7rem}.manual{color:#b3c4d4;font-size:13px;margin:1rem 0 0}.key{font:600 15px ui-monospace,monospace;letter-spacing:.12em;color:#eef6ff;user-select:all}</style>
</head><body><section><h2>1. Scan in Google Authenticator</h2>${qrSvg(otpauth, 300)}${manual}<details><summary>otpauth link</summary><code>${escapeXml(otpauth)}</code></details></section><section><h2>2. Scan in Regardless</h2>${qrSvg(link, 300)}<code>${escapeXml(link)}</code></section></body></html>
`;
  return writeQrPage(filename, html, open);
}
