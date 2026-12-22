/** Browser files, component samples and report art. */
import { fileURLToPath } from "node:url";
import { appearanceCatalog } from "../../answer-tools/appearance.js";
import { componentCatalog, componentExample } from "../../answer-tools/component-library.js";
import { expandedReportIconBuckets, expandedReportIconSprite } from "../../answer-tools/expanded-report-icons.js";
import { reportArtIndex } from "../../answer-tools/report-art.js";
import { renderReportScene } from "../../answer-tools/report-scene-library.js";
import { renderVisualSelection } from "../../answer-tools/server-components.js";
import { sensorError } from "../http-errors.js";
import type { ArtResponse, VisualResponse, HttpApp } from "../http-types.js";
import { appPagePath, unknownWeatherPath, weatherPathQuestion, weatherDocumentHeaders } from "../../../public/weather-path.js";
import { staticFiles, staticRoute } from "../static-files.js";

// Static files are an exact list rather than Plat's StaticFolder, so nothing else in public/ is reachable.
interface StaticResponse {
  setHeader(name: string, value: string): void;
  sendFile(path: string): void;
}

function trustedArt(res: ArtResponse, body: string, type: string) {
  res.setHeader("Content-Type", type + "; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'none'");
  res.end(body);
}

export function mountAssetRoutes(app: HttpApp): void {
  for (const file of staticFiles) {
    const serve = (req: { query?: { embed?: unknown } }, res: StaticResponse) => {
      const embedded = file === "ask.html" && req.query?.embed === "home";
      const imagePolicy =
        file === "home.html"
          ? "; img-src 'self' https://tile.openstreetmap.org"
          : file === "ask.html"
            ? "; img-src 'self' blob: https://upload.wikimedia.org"
            : file === "wardrobe.html" || file === "sports.html"
              ? "; img-src 'self' blob:"
              : "";
      res.setHeader(
        "Content-Security-Policy",
        file === "regardless-offline.html"
          ? "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'"
          : "default-src 'self'; style-src 'self'; object-src 'none'; base-uri " +
              (file === "home.html" ? "'self'" : "'none'") + "; frame-ancestors " +
              (embedded ? "'self'" : "'none'") +
              imagePolicy + (file === "home.html" ? "; connect-src 'self' https://api.groq.com" : ""),
      );
      if (file === "regardless.webmanifest") res.setHeader("Content-Type", "application/manifest+json");
      if (file === "regardless-sw.js") {
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Service-Worker-Allowed", "/");
      }
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.sendFile(fileURLToPath(new URL("../../../public/" + file, import.meta.url)));
    };
    app.get(staticRoute(file), serve);
    if (file.endsWith(".html") && file !== "home.html" && file !== "index.html") app.get("/" + file, serve);
    if (file === "index.html") app.get("/explore.html", serve);
    if (file === "home.html") {
      app.get(appPagePath, serve);
      app.get(unknownWeatherPath, (
        req: { path: string; headers: { accept?: string; "sec-fetch-dest"?: string }; query?: { embed?: unknown } },
        res: StaticResponse, next: () => void,
      ) => {
        if (!weatherDocumentHeaders(req.headers) || !weatherPathQuestion(req.path)) return next();
        serve(req, res);
      });
    }
  }
  app.get("/componentCatalog", (_req: unknown, res: ArtResponse) => trustedArt(res, JSON.stringify(componentCatalog), "application/json"));
  app.get("/componentPreview", async (req: { originalUrl: string }, res: VisualResponse) => {
    // Only fixed server-authored samples can be rendered without agent credentials.
    if (req.originalUrl.length > 300) {
      res.status(400).json({ error: "Invalid sample preview options." });
      return;
    }
    const params = new URLSearchParams(req.originalUrl.split("?")[1] ?? "");
    const keys = [...params.keys()];
    if (new Set(keys).size !== keys.length || keys.some((key) => !["component", "theme", "width"].includes(key))) {
      res.status(400).json({ error: "Invalid sample preview options." });
      return;
    }
    const component = componentExample(params.get("component")),
      width = Number(params.get("width") ?? 560),
      theme = params.get("theme");
    if (!component) {
      res.status(404).json({ error: "Sample component not found." });
      return;
    }
    if (![360, 480, 560, 720].includes(width) || (theme !== null && !appearanceCatalog.themes.some((item) => item.id === theme))) {
      res.status(400).json({ error: "Choose an available preview size and theme." });
      return;
    }
    try {
      const result = await renderVisualSelection({ format: "svg", component, width, ...(theme === null ? {} : { theme }) });
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=1800");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.end(result.bytes);
    } catch (error) {
      sensorError(res, error);
    }
  });
  app.get("/report-art/index.json", (_req: unknown, res: ArtResponse) => trustedArt(res, reportArtIndex, "application/json"));
  for (const bucket of expandedReportIconBuckets) {
    app.get("/report-art/icons-lucide/" + bucket + ".svg", (_req: unknown, res: ArtResponse) => {
      const art = expandedReportIconSprite(bucket);
      if (!art) {
        res.status(404).json({ error: "Illustration not found." });
        return;
      }
      trustedArt(res, art, "image/svg+xml");
    });
  }
  app.get("/report-art/:filename", (req: { params: { filename?: string } }, res: ArtResponse) => {
    const file = req.params.filename;
    const art = typeof file === "string" && file.endsWith(".svg") ? renderReportScene(file.slice(0, -4)) : undefined;
    if (!art) {
      res.status(404).json({ error: "Illustration not found." });
      return;
    }
    trustedArt(res, art, "image/svg+xml");
  });
}

