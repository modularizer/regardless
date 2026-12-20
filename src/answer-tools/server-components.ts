/** Hosted adapter. Authentication and board lookup stay outside the shared renderer. */
import type { BoardDisplay } from "./board-display.js";
import type { Theme } from "./appearance.js";
import { encodeVisualFrames } from "./server-visual.js";
import { prepareVisualSelection } from "./visual-selection.js";

export async function renderVisualSelection(input: unknown, defaultTheme?: Theme, readBoard?: () => BoardDisplay | null) {
  const { format, width, height, frameSvg } = prepareVisualSelection(input, defaultTheme, readBoard);
  return encodeVisualFrames(format, width, height, frameSvg);
}
