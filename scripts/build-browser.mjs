/** Build a static, offline-installable client without a Node/API process at runtime. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";

import { browserServiceWorker, browserShellEntries } from "./browser-service-worker.mjs";
import { emitBrowserWeatherSql } from "./browser-weather-sql.mjs";
import { browserHomeShell } from "./browser-home-shell.mjs";
import { emitBrowserReportArt } from "./browser-report-art.mjs";
import { publicBrowserGeminiKey } from "./browser-gemini-config.mjs";
import { emitSelfHostDownloads } from "./build-self-host.mjs";

const geminiKey = publicBrowserGeminiKey();
const root = fileURLToPath(new URL("..", import.meta.url));
const source = join(root, "public");
const privateMirror = await readFile(join(root, ".regardless-public-base"), "utf8")
  .then(() => true, (error) => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
const output = join(root, "dist-browser");
const runtime = "regardless-browser.js";
const cloudflarePages = process.argv.includes("--cloudflare-pages");
const assetList = [];
async function copyAssets(relative = "") {
  const entries = await readdir(join(source, relative), { withFileTypes: true });
  for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = relative ? relative + "/" + item.name : item.name;
    if (item.isDirectory()) {
      await copyAssets(path);
      continue;
    }
    if (!item.isFile() || path === "_headers" || item.name.startsWith(".") || /\.test\./.test(item.name) || item.name.endsWith(".d.ts")) continue;
    // The hosted app exposes public/index.html at /explore.html, with Home at /.
    const destination = path === "index.html" ? "explore.html" : path;
    let bytes = await readFile(join(source, path));
    if (path.endsWith(".html")) {
      const html = bytes.toString();
      if (path === "home.html") bytes = Buffer.from(browserHomeShell(html, runtime));
      else if (path !== "url-guide.html") {
        const toRoot = relative ? "../".repeat(relative.split("/").length) : "./";
        const install = /\bsrc=["'][^"']*\bpwa\.js["']/i.test(html) ? "" : `<script type="module" src="${toRoot}pwa.js"></script>\n`;
        bytes = Buffer.from(html.replace("</head>", `<script src="${toRoot}${runtime}"></script>\n${install}</head>`));
      }
    }
    await mkdir(dirname(join(output, destination)), { recursive: true });
    await writeFile(join(output, destination), bytes);
    assetList.push(destination);
  }
}
await copyAssets();
assetList.push(...(await emitBrowserReportArt(output)));
// OCR is entirely local. Large engine files are fetched only on first use, not on home startup.
const ocr = Object.fromEntries([
  ["api.js", "tesseract.js/dist/tesseract.esm.min.js"],
  ["api.js.LICENSE.txt", "tesseract.js/dist/tesseract.min.js.LICENSE.txt"],
  ["worker.min.js", "tesseract.js/dist/worker.min.js"],
  ["worker.min.js.LICENSE.txt", "tesseract.js/dist/worker.min.js.LICENSE.txt"],
  ["tesseract-core-lstm.wasm.js", "tesseract.js-core/tesseract-core-lstm.wasm.js"],
  ["tesseract-core-simd-lstm.wasm.js", "tesseract.js-core/tesseract-core-simd-lstm.wasm.js"],
  ["core.LICENSE", "tesseract.js-core/LICENSE"],
  ["eng.traineddata.gz", "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"],
  ["data.README.md", "@tesseract.js-data/eng/README.md"],
]);
const lazyAssets = await emitBrowserWeatherSql(root, output);
assetList.push(...lazyAssets);
await mkdir(join(output, "surf-catalog"), { recursive: true });
for (const name of ["pacific.tsv", "atlantic.tsv", "gulf-and-islands.tsv"]) {
  const asset = "surf-catalog/" + name;
  await writeFile(join(output, asset), await readFile(join(root, "resources", "surf", name)));
  assetList.push(asset);
  lazyAssets.push(asset);
}
await mkdir(join(output, "local-ocr"), { recursive: true });
for (const [name, modulePath] of Object.entries(ocr)) {
  const file = "local-ocr/" + name;
  await writeFile(join(output, file), await readFile(join(root, "node_modules", modulePath)));
  assetList.push(file);
  lazyAssets.push(file);
}

const homepage = await readFile(join(output, "home.html"));
await writeFile(join(output, "index.html"), homepage);
// Old invitation URLs open the main experience, preserving their connection fragment.
const legacyHome = homepage
  .toString()
  .replace(
    "<head>",
    '<head><script>history.replaceState(history.state,"",new URL("./",location.href).pathname+location.search+location.hash)</script>',
  );
await writeFile(join(output, "browser-weather-sync.html"), legacyHome);
// GitHub Pages uses this shell as its custom 404. Cloudflare Pages uses its native SPA fallback instead:
// a top-level 404.html disables that fallback, and a catch-all _redirects rule replaces real files like tunnel.json.
if (cloudflarePages) await rm(join(output, "404.html"), { force: true });
else await writeFile(join(output, "404.html"), homepage);
await rm(join(output, "_redirects"), { force: true });
assetList.push(
  "index.html",
  runtime,
  "provider-cors.js",
  "weather-sync-settings.js",
  "local-visual-media.js",
  ...(privateMirror ? [] : await emitSelfHostDownloads(root, output)),
);
await build({
  absWorkingDir: root,
  entryPoints: [join(root, "src/browser/local-runtime.ts")],
  outfile: join(output, runtime),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  define: {
    __BROWSER_BUILD_ASSETS__: JSON.stringify(assetList),
    __REGARDLESS_PUBLIC_GEMINI_KEY__: JSON.stringify(geminiKey),
  },
  plugins: [
    {
      name: "browser-provider-storage",
      setup(builder) {
        builder.onResolve({ filter: /\/home-public-search\.js$/ }, () => ({
          path: resolve(root, "src/browser/home-public-search.ts"),
        }));
        builder.onResolve({ filter: /\/history-plan-platform\.js$/ }, () => ({
          path: resolve(root, "src/browser/history-plan-platform.ts"),
        }));
        builder.onResolve({ filter: /\/daily-weather-database\.js$/ }, () => ({
          path: resolve(root, "src/browser/daily-weather-database.ts"),
        }));
        builder.onResolve({ filter: /\/provider-archive\.js$/ }, () => ({
          path: resolve(root, "src/browser/provider-weather-runtime.ts"),
        }));
      },
    },
  ],
});
await build({
  absWorkingDir: root,
  entryPoints: [join(root, "src/browser/provider-cors.ts")],
  outfile: join(output, "provider-cors.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
});
await build({
  absWorkingDir: root,
  entryPoints: [join(root, "src/browser/weather-sync-settings.ts")],
  outfile: join(output, "weather-sync-settings.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
});
const visualThemes = JSON.parse(await readFile(join(source, "report-art/themes.json"), "utf8"));
const visualArt = await tsImport("../src/answer-tools/report-art.ts", import.meta.url);
await build({
  absWorkingDir: root,
  entryPoints: [join(root, "src/browser/visual-media.ts")],
  outfile: join(output, "local-visual-media.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  define: {
    __RENDER_THEMES__: JSON.stringify(visualThemes),
    __RENDER_ICON_IDS__: JSON.stringify([...visualArt.reportIconIds]),
    __RENDER_ILLUSTRATION_IDS__: JSON.stringify([...visualArt.reportIllustrationIds]),
  },
  plugins: [
    {
      name: "browser-visual-platform",
      setup(builder) {
        builder.onResolve({ filter: /\/appearance\.js$/ }, () => ({ path: resolve(root, "src/browser/appearance-render-runtime.ts") }));
        builder.onResolve({ filter: /\/custom-reports\.js$/ }, () => ({ path: resolve(root, "src/browser/visual-report-runtime.ts") }));
      },
    },
  ],
});
const entries = assetList.filter((path) => path !== "regardless-sw.js");
const coreEntries = await browserShellEntries(output, entries, runtime);
const digest = createHash("sha256");
digest.update(browserServiceWorker(entries, coreEntries, "revision"));
for (const path of entries) digest.update(path).update(await readFile(join(output, path)));
const revision = digest.digest("hex").slice(0, 16);
// Stamp the HTML after deriving its release identifier (no circular hash).
// The client can detect a controller change even if it happened before pwa.js started.
for (const path of entries.filter(name => name.endsWith(".html"))) {
  const file = join(output, path);
  const html = await readFile(file, "utf8");
  if (/<\/head>/i.test(html)) await writeFile(file, html.replace(/<\/head>/i, `<meta name="regardless-release" content="${revision}">\n</head>`));
}
const coreHashes = Object.fromEntries(await Promise.all(coreEntries.filter(path=>!path.endsWith(".html")).map(async path=>[
  path, createHash("sha256").update(await readFile(join(output,path))).digest("hex"),
])));
await writeFile(join(output, "regardless-sw.js"), browserServiceWorker(entries, coreEntries, revision, coreHashes));
await writeFile(join(output, "_headers"), await readFile(join(source, "_headers")));
console.log("Browser-only app built in dist-browser/. Publish the static files; no app server or Postgres is required.");
