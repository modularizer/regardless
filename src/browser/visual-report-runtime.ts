/** Shared report schema, using the same static catalog IDs as hosted SSR. */
import { parseReportSpec } from "../answer-tools/custom-report-domain.js";
import { parseTheme } from "./appearance-render-runtime.js";
declare const __RENDER_ICON_IDS__: string[];
declare const __RENDER_ILLUSTRATION_IDS__: string[];
const rules = { iconIds: new Set(__RENDER_ICON_IDS__), illustrationIds: new Set(__RENDER_ILLUSTRATION_IDS__), parseTheme };
export const parseCustomReportSpec = (input: unknown) => parseReportSpec(input, rules);
