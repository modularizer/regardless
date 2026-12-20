/** Capabilities and validation shared by on-device editing and layout replication. */
import { HomeLayoutError, type HomeLayout, type HomeBookmarkPath, type HomeShortcutId, type HomeWidgetId } from "./home-layout-domain.js";

/** Only show actions we can actually execute in the static build. */
export const browserHomeCapabilities = {
  runtime: "browser",
  widgets: ["current-weather", "forecast-week", "forecast-confidence", "forecast-notices"] satisfies HomeWidgetId[],
  shortcuts: ["outfit", "journal", "forecast-compare"] satisfies HomeShortcutId[],
  bookmarks: ["/", "/ask.html", "/wardrobe.html", "/marine.html"] satisfies HomeBookmarkPath[],
} as const;

export function validateBrowserHomeLayout(layout: HomeLayout) {
  const { widgets, shortcuts, bookmarks } = browserHomeCapabilities;
  if (layout.widgets.some((id) => !widgets.some((allowed) => allowed === id)) ||
      layout.shortcuts.some((id) => !shortcuts.some((allowed) => allowed === id)) ||
      layout.bookmarks.some(({ path }) => !bookmarks.some((allowed) => allowed === path) && !path.startsWith("/ask.html?q=")) ||
      Object.keys(layout.images ?? {}).length)
    throw new HomeLayoutError("This layout uses a shortcut, bookmark, widget, or hosted artwork that isn’t supported in the browser.");
}

