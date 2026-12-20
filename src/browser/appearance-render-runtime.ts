/** Browser renderer uses the same versioned palettes bundled at build time. */
import { AppearanceError, parseThemeAgainst, type Theme } from "../answer-tools/appearance-domain.js";
declare const __RENDER_THEMES__: typeof import("../answer-tools/appearance.js").appearanceCatalog;
export const appearanceCatalog: typeof __RENDER_THEMES__ = __RENDER_THEMES__;
const presets = new Map(appearanceCatalog.themes.map(preset => [preset.id, preset]));
export const parseTheme = (value: unknown) => parseThemeAgainst(value, id => presets.has(id));
export function paletteFor(theme: Theme): (typeof appearanceCatalog.themes)[number] {
  const base = presets.get(typeof theme === "string" ? theme : theme.preset);
  if (!base) throw new AppearanceError("Choose a listed theme preset.");
  return typeof theme === "string" || !theme.accent ? base : { ...base, accent: theme.accent };
}
export const serverDefaultTheme = (): Theme => parseTheme(appearanceCatalog.default);
export type { Theme };
