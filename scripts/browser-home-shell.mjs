import { appPathTail } from "../public/weather-path.js";

/** Anchor assets before starting the browser runtime, even on a subdirectory deep link. */
export function browserHomeShell(html, runtime = "regardless-browser.js") {
  const links = [];
  const collect = (tag, attributes) => {
    const entry = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
    if (entry.rel === "help" || entry.rel === "describedby") return tag;
    links.push(entry);
    return "";
  };
  return html.replace(/<link\b([^>]+)>/g, collect)
    .replace(/<script type="module" src="\.\/(?:pwa|home-weather)\.js"><\/script>/g, "")
    .replace('<base href="/" />', () => {
      const data = JSON.stringify({ links, route: appPathTail, runtime }).replaceAll("<", "\\u003c");
      return '<script>((config) => {\n' +
        '  const path = location.pathname;\n' +
        '  const index = path.search(new RegExp(config.route, "i"));\n' +
        '  const base = document.createElement("base");\n' +
        '  const scoped = navigator.serviceWorker?.controller?.scriptURL;\n' +
        '  const pagesRepo = location.hostname.endsWith(".github.io") && path.split("/").filter(Boolean).length > 1 ? "/" + path.split("/")[1] + "/" : null;\n' +
        '  const pathRoot = scoped ? new URL("./", scoped).pathname : index === 0 ? "/" : pagesRepo ?? (index > 0 ? path.slice(0, index + 1) : "/");\n' +
        '  base.href = new URL(pathRoot, location.href).href;\n' +
        '  document.head.append(base);\n' +
        '  for (const attributes of config.links) {\n' +
        '    const link = document.createElement("link");\n' +
        '    for (const [key, value] of Object.entries(attributes)) link.setAttribute(key, value);\n' +
        '    if (attributes.rel === "stylesheet") link.setAttribute("blocking", "render");\n' +
        '    document.head.append(link);\n' +
        '  }\n' +
        '  const local = document.createElement("script");\n' +
        '  local.src = new URL(config.runtime, base.href).href;\n' +
        '  const start = () => { void import(new URL("pwa.js", base.href)); void import(new URL("home-weather.js", base.href)); };\n' +
        '  local.addEventListener("load", () => document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", start, {once:true}) : start());\n' +
        '  document.head.append(local);\n' +
        '})(' + data + ');</script>';
    });
}
