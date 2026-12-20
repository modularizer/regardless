/** One versioned palette vocabulary shared by live reports, browser preferences and server media. */
import { readFileSync } from "node:fs";
interface Palette {
  id: string;
  name: string;
  artwork: string;
  dark: string;
  accent: string;
  paper: string;
  line: string;
  ridge: string;
}
import { AppearanceError, parseThemeAgainst, type Theme } from "./appearance-domain.js";
export { AppearanceError, type Theme } from "./appearance-domain.js";
export const appearanceCatalog = JSON.parse(readFileSync(new URL("../../public/report-art/themes.json", import.meta.url), "utf8")) as {
  version: number;
  default: string;
  themes: Palette[];
};
const presets = new Map(appearanceCatalog.themes.map((theme) => [theme.id, theme]));
export const parseTheme = (value: unknown) => parseThemeAgainst(value, (id) => presets.has(id));
export function paletteFor(theme: Theme): Palette {
  const base = presets.get(typeof theme === "string" ? theme : theme.preset);
  if (!base) throw new AppearanceError("Choose a listed theme preset.");
  return typeof theme === "string" || !theme.accent ? base : { ...base, accent: theme.accent };
}
/** Unpaired callers use the operator's validated default, never another visitor's preference. */
export function serverDefaultTheme(): Theme {
  return parseTheme(process.env.REGARDLESS_RENDER_THEME ?? appearanceCatalog.default);
}
